// Layout of Contract:
// version
// imports
// errors
// interfaces, libraries, contracts
// Type declarations
// State variables
// Events
// Modifiers
// Functions

// Layout of Functions:
// constructor
// receive function (if exists)
// fallback function (if exists)
// external
// public
// internal
// private
// internal & private view & pure functions
// external & public view & pure functions

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseHook} from "@openzeppelin/uniswap-hooks/base/BaseHook.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";

import {Action, ExitReason, SyndicateHookData} from "./libraries/SyndicateTypes.sol";
import {PriceMath} from "./libraries/PriceMath.sol";

error SyndicateHook__OnlyDeployer();
error SyndicateHook__RouterAlreadySet();
error SyndicateHook__MissingAction();
error SyndicateHook__InvalidAction(Action action);
error SyndicateHook__DealAlreadyOpen(uint256 dealId);
error SyndicateHook__DealNotOpen(uint256 dealId);
error SyndicateHook__PriceDeviation(uint160 sqrtPriceX96, uint160 snapshotSqrtPriceX96);
error SyndicateHook__RangeExcludesPrice(int24 tick, int24 tickLower, int24 tickUpper);
error SyndicateHook__RebalanceCooldown(uint256 readyAt);

/**
 * @title SyndicateHook
 * @author Muzammil (Eunum)
 * @notice The referee of Syndicate. The router keeps the books; this hook enforces the rules on every pool action
 * (DESIGN_PROBLEMS.md P11):
 *  1. Block-start snapshot: the first hook call in each block stores the price, tick and active liquidity before
 *     any in-block manipulation. The router values deposits (P15) and checks the liquidity floor (P10) with it;
 *     the hook checks Syndicate adds against it (P13).
 *  2. Mandatory rules for Syndicate positions (`sender == router`): every call carries a valid action label, adds
 *     are price-checked, and rebalances must contain the current tick and respect a cooldown.
 *  3. Deal history (P17): per-deal tokens in/out, fees, rebalances, exit reason and net result vs HODL, plus
 *     per-manager stats.
 * Other LPs and swappers use the pool normally; for them the hook only takes the snapshot.
 * @dev No delta-returning permissions are enabled, so the hook can never move anyone's funds.
 * The snapshot lives in regular storage, not transient storage: it must survive across transactions in a block.
 */
contract SyndicateHook is BaseHook {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using BalanceDeltaLibrary for BalanceDelta;

    /*//////////////////////////////////////////////////////////////
                            TYPE DECLARATIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @notice A pool's state at the start of a block.
     * @dev Packed: blockNumber (64) + sqrtPriceX96 (160) + tick (24) = 248 bits in one slot; liquidity in a second.
     */
    struct Snapshot {
        uint64 blockNumber;
        uint160 sqrtPriceX96;
        int24 tick;
        uint128 liquidity;
    }

    /**
     * @notice The verifiable history of one deal, measured at the position level (Bob manages the whole position).
     * @dev `netVsHodl` is in token1 units and set when the deal closes.
     */
    struct DealRecord {
        address manager;
        uint64 openedAt;
        uint64 closedAt;
        uint32 rebalanceCount;
        ExitReason exitReason;
        PoolId poolId;
        uint128 amount0In;
        uint128 amount1In;
        uint128 amount0Out;
        uint128 amount1Out;
        uint128 fees0;
        uint128 fees1;
        uint64 lastRebalanceAt;
        int256 netVsHodl;
    }

    /// @notice Aggregate track record of one manager across all of their deals.
    struct ManagerStats {
        uint32 dealsOpened;
        uint32 dealsClosed;
        uint32 autoExits;
        int256 sumNetVsHodl;
    }

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 private constant BPS = 10_000;
    uint256 private constant HOOK_DATA_LENGTH = 96; // abi.encode(Action, uint256, address)

    /// @dev Max |sqrtPrice − block-start sqrtPrice| on Syndicate adds, in bps of the snapshot sqrtPrice.
    uint16 private immutable i_maxSqrtPriceDeviationBps;
    /// @dev Minimum seconds between two rebalances of the same deal.
    uint32 private immutable i_rebalanceCooldown;
    /// @dev The only account allowed to wire the router.
    address private immutable i_deployer;

    /// @dev The only sender whose positions are Syndicate positions. Set once (circular deploy dependency).
    address private s_router;
    mapping(PoolId poolId => Snapshot snapshot) internal s_snapshots;
    mapping(uint256 dealId => DealRecord record) internal s_deals;
    mapping(address manager => ManagerStats stats) internal s_managerStats;

    /*//////////////////////////////////////////////////////////////
                                EVENTS
    //////////////////////////////////////////////////////////////*/

    event RouterSet(address indexed router);
    event SnapshotTaken(PoolId indexed poolId, uint64 blockNumber, uint160 sqrtPriceX96, int24 tick, uint128 liquidity);
    event DealOpened(uint256 indexed dealId, address indexed manager, PoolId indexed poolId, uint128 amount0, uint128 amount1);
    event DealRebalanced(uint256 indexed dealId, int24 tickLower, int24 tickUpper);
    event DealClosed(uint256 indexed dealId, address indexed manager, ExitReason reason, int256 netVsHodl);

    /*//////////////////////////////////////////////////////////////
                                FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @param poolManager_ The Uniswap v4 PoolManager.
     * @param deployer The account allowed to call `setRouter` once.
     * @param maxSqrtPriceDeviationBps Max sqrtPrice deviation from the block-start snapshot on Syndicate adds, in bps.
     * 100 bps on sqrtPrice ≈ 2% on price: room for a rebalance's own swap impact, not for manipulation.
     * @param rebalanceCooldown Minimum seconds between rebalances of one deal.
     * @dev The deployment address must encode this hook's permissions (BaseHook validates it).
     */
    constructor(IPoolManager poolManager_, address deployer, uint16 maxSqrtPriceDeviationBps, uint32 rebalanceCooldown)
        BaseHook(poolManager_)
    {
        i_deployer = deployer;
        i_maxSqrtPriceDeviationBps = maxSqrtPriceDeviationBps;
        i_rebalanceCooldown = rebalanceCooldown;
    }

    /*//////////////////////////////////////////////////////////////
                            EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @notice Wires the Syndicate router. Callable once, by the deployer.
     * @dev The hook address must be mined before the router exists, so the link is set after both are deployed.
     * @param router The SyndicateRouter address.
     */
    function setRouter(address router) external {
        if (msg.sender != i_deployer) revert SyndicateHook__OnlyDeployer();
        if (s_router != address(0)) revert SyndicateHook__RouterAlreadySet();
        s_router = router;
        emit RouterSet(router);
    }

    /**
     * @notice Returns this block's block-start snapshot, taking it if nobody has touched the pool yet this block.
     * @dev Safe for anyone to call: every price or liquidity change passes through this hook's before-callbacks
     * first, so if no snapshot exists for this block, the live state is the block-start state.
     * @param key The pool.
     * @return The block-start snapshot.
     */
    function snapshot(PoolKey calldata key) external returns (Snapshot memory) {
        return _takeSnapshot(key.toId());
    }

    /*//////////////////////////////////////////////////////////////
                            INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc BaseHook
    /// @dev Snapshot only. Never alters the swap.
    function _beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata)
        internal
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        _takeSnapshot(key.toId());
        return (this.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    /// @inheritdoc BaseHook
    /// @dev Snapshot, then for router adds: price check (P13 cap 3) and, for rebalances, range + cooldown (caps 1, 2).
    function _beforeAddLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata params,
        bytes calldata hookData
    ) internal override returns (bytes4) {
        PoolId poolId = key.toId();
        Snapshot memory snap = _takeSnapshot(poolId);
        if (sender != s_router) return this.beforeAddLiquidity.selector;

        (Action action, uint256 dealId,) = _decode(hookData);
        if (action != Action.MATCH && action != Action.REBALANCE_ADD) revert SyndicateHook__InvalidAction(action);

        (uint160 sqrtPriceX96, int24 tick,,) = poolManager.getSlot0(poolId);
        _checkDeviation(sqrtPriceX96, snap.sqrtPriceX96);

        if (action == Action.MATCH) {
            if (s_deals[dealId].openedAt != 0) revert SyndicateHook__DealAlreadyOpen(dealId);
        } else {
            DealRecord storage deal = _requireOpen(dealId);
            if (tick < params.tickLower || tick >= params.tickUpper) {
                revert SyndicateHook__RangeExcludesPrice(tick, params.tickLower, params.tickUpper);
            }
            uint256 readyAt = uint256(deal.lastRebalanceAt) + i_rebalanceCooldown;
            if (deal.lastRebalanceAt != 0 && block.timestamp < readyAt) revert SyndicateHook__RebalanceCooldown(readyAt);
            deal.lastRebalanceAt = uint64(block.timestamp);
            deal.rebalanceCount++;
            emit DealRebalanced(dealId, params.tickLower, params.tickUpper);
        }
        return this.beforeAddLiquidity.selector;
    }

    /// @inheritdoc BaseHook
    /// @dev Opens the deal record on MATCH (tokens in); records fees on other router adds.
    function _afterAddLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata,
        BalanceDelta delta,
        BalanceDelta feesAccrued,
        bytes calldata hookData
    ) internal override returns (bytes4, BalanceDelta) {
        if (sender != s_router) return (this.afterAddLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);

        (Action action, uint256 dealId, address manager) = _decode(hookData);
        if (action == Action.MATCH) {
            // Principal is negative (owed to the pool); a fresh position has no fees.
            uint128 in0 = _abs(delta.amount0() - feesAccrued.amount0());
            uint128 in1 = _abs(delta.amount1() - feesAccrued.amount1());
            DealRecord storage deal = s_deals[dealId];
            deal.manager = manager;
            deal.openedAt = uint64(block.timestamp);
            deal.poolId = key.toId();
            deal.amount0In = in0;
            deal.amount1In = in1;
            s_managerStats[manager].dealsOpened++;
            emit DealOpened(dealId, manager, deal.poolId, in0, in1);
        } else {
            _recordFees(_requireOpen(dealId), feesAccrued);
        }
        return (this.afterAddLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);
    }

    /// @inheritdoc BaseHook
    /// @dev Snapshot, then for router removals: the label must be a valid removal action on an open deal.
    function _beforeRemoveLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata,
        bytes calldata hookData
    ) internal override returns (bytes4) {
        _takeSnapshot(key.toId());
        if (sender != s_router) return this.beforeRemoveLiquidity.selector;

        (Action action, uint256 dealId,) = _decode(hookData);
        if (
            action != Action.POKE && action != Action.REBALANCE_REMOVE && action != Action.WITHDRAW
                && !_isClose(action)
        ) revert SyndicateHook__InvalidAction(action);
        _requireOpen(dealId);
        return this.beforeRemoveLiquidity.selector;
    }

    /// @inheritdoc BaseHook
    /// @dev Records fees, tokens out (withdrawals and closes only) and closes the deal record on CLOSE_* actions.
    function _afterRemoveLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata,
        BalanceDelta delta,
        BalanceDelta feesAccrued,
        bytes calldata hookData
    ) internal override returns (bytes4, BalanceDelta) {
        if (sender != s_router) return (this.afterRemoveLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);

        (Action action, uint256 dealId,) = _decode(hookData);
        DealRecord storage deal = _requireOpen(dealId);
        _recordFees(deal, feesAccrued);

        if (action == Action.WITHDRAW || _isClose(action)) {
            // Principal leaving the position. Rebalance removals move liquidity internally and don't count.
            deal.amount0Out += _abs(delta.amount0() - feesAccrued.amount0());
            deal.amount1Out += _abs(delta.amount1() - feesAccrued.amount1());
        }
        if (_isClose(action)) _close(deal, dealId, action, key.toId());
        return (this.afterRemoveLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);
    }

    /**
     * @dev Stores the live pool state as this block's snapshot, unless one was already taken this block.
     * @param poolId The pool.
     * @return snap The block-start snapshot.
     */
    function _takeSnapshot(PoolId poolId) internal returns (Snapshot memory snap) {
        snap = s_snapshots[poolId];
        if (snap.blockNumber == block.number) return snap;
        snap = _liveState(poolId);
        s_snapshots[poolId] = snap;
        emit SnapshotTaken(poolId, snap.blockNumber, snap.sqrtPriceX96, snap.tick, snap.liquidity);
    }

    /**
     * @dev Closes a deal record: exit reason, close time and net result vs HODL, valued at the block-start price
     * (which can't be moved within the block). Updates the manager's stats.
     */
    function _close(DealRecord storage deal, uint256 dealId, Action action, PoolId poolId) internal {
        ExitReason reason = action == Action.CLOSE_ALEX_EXIT
            ? ExitReason.ALEX_EXIT
            : action == Action.CLOSE_BOB ? ExitReason.BOB_CLOSED : ExitReason.AUTO_EXIT;

        uint160 sqrtP = s_snapshots[poolId].sqrtPriceX96;
        uint256 hodlValue = PriceMath.valueInToken1(deal.amount0In, deal.amount1In, sqrtP);
        uint256 dealValue =
            PriceMath.valueInToken1(uint256(deal.amount0Out) + deal.fees0, uint256(deal.amount1Out) + deal.fees1, sqrtP);
        int256 net = int256(dealValue) - int256(hodlValue);

        deal.closedAt = uint64(block.timestamp);
        deal.exitReason = reason;
        deal.netVsHodl = net;

        ManagerStats storage stats = s_managerStats[deal.manager];
        stats.dealsClosed++;
        stats.sumNetVsHodl += net;
        if (reason == ExitReason.AUTO_EXIT) stats.autoExits++;
        emit DealClosed(dealId, deal.manager, reason, net);
    }

    /// @dev Adds a modification's realized fees to the deal record.
    function _recordFees(DealRecord storage deal, BalanceDelta feesAccrued) internal {
        deal.fees0 += _abs(feesAccrued.amount0());
        deal.fees1 += _abs(feesAccrued.amount1());
    }

    /*//////////////////////////////////////////////////////////////
                    INTERNAL & PRIVATE VIEW & PURE FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev The pool's current price, tick and active liquidity, stamped with this block number.
    function _liveState(PoolId poolId) internal view returns (Snapshot memory snap) {
        (uint160 sqrtPriceX96, int24 tick,,) = poolManager.getSlot0(poolId);
        snap = Snapshot({
            blockNumber: uint64(block.number),
            sqrtPriceX96: sqrtPriceX96,
            tick: tick,
            liquidity: poolManager.getLiquidity(poolId)
        });
    }

    /// @dev Returns an open deal record or reverts.
    function _requireOpen(uint256 dealId) internal view returns (DealRecord storage deal) {
        deal = s_deals[dealId];
        if (deal.openedAt == 0 || deal.exitReason != ExitReason.OPEN) revert SyndicateHook__DealNotOpen(dealId);
    }

    /// @dev Reverts if `sqrtPriceX96` is further than the cap from the block-start snapshot.
    function _checkDeviation(uint160 sqrtPriceX96, uint160 snapSqrtPriceX96) internal view {
        uint256 diff =
            sqrtPriceX96 > snapSqrtPriceX96 ? sqrtPriceX96 - snapSqrtPriceX96 : snapSqrtPriceX96 - sqrtPriceX96;
        if (diff * BPS > uint256(snapSqrtPriceX96) * i_maxSqrtPriceDeviationBps) {
            revert SyndicateHook__PriceDeviation(sqrtPriceX96, snapSqrtPriceX96);
        }
    }

    /**
     * @dev Decodes the router's label. Mandatory: a router call without a valid label reverts; it is never treated
     * as "not a Syndicate action" (the CoPool lesson).
     */
    function _decode(bytes calldata hookData) internal pure returns (Action action, uint256 dealId, address manager) {
        if (hookData.length != HOOK_DATA_LENGTH) revert SyndicateHook__MissingAction();
        (action, dealId, manager) = SyndicateHookData.decode(hookData);
        if (action == Action.NONE) revert SyndicateHook__MissingAction();
    }

    function _isClose(Action action) internal pure returns (bool) {
        return action == Action.CLOSE_ALEX_EXIT || action == Action.CLOSE_BOB || action == Action.CLOSE_AUTO_EXIT;
    }

    function _abs(int128 x) internal pure returns (uint128) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return x < 0 ? uint128(-x) : uint128(x);
    }

    /*//////////////////////////////////////////////////////////////
                    EXTERNAL & PUBLIC VIEW & PURE FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @notice A pool's block-start snapshot without writing state.
     * @dev Returns the stored snapshot if one was taken this block, else the live state (equal, see `snapshot`).
     * @param poolId The pool.
     * @return snap The block-start snapshot.
     */
    function peekSnapshot(PoolId poolId) external view returns (Snapshot memory snap) {
        snap = s_snapshots[poolId];
        if (snap.blockNumber != block.number) snap = _liveState(poolId);
    }

    /**
     * @notice The history of one deal.
     * @param dealId The deal (same id as in the router).
     * @return The deal record.
     */
    function getDeal(uint256 dealId) external view returns (DealRecord memory) {
        return s_deals[dealId];
    }

    /**
     * @notice A manager's track record across all of their deals.
     * @param manager The manager (Bob).
     * @return The manager's stats.
     */
    function getManagerStats(address manager) external view returns (ManagerStats memory) {
        return s_managerStats[manager];
    }

    /// @notice The SyndicateRouter whose positions this hook polices.
    function getRouter() external view returns (address) {
        return s_router;
    }

    /// @notice The account allowed to wire the router.
    function getDeployer() external view returns (address) {
        return i_deployer;
    }

    /// @notice Max sqrtPrice deviation from the block-start snapshot on Syndicate adds, in bps.
    function getMaxSqrtPriceDeviationBps() external view returns (uint16) {
        return i_maxSqrtPriceDeviationBps;
    }

    /// @notice Minimum seconds between rebalances of one deal.
    function getRebalanceCooldown() external view returns (uint32) {
        return i_rebalanceCooldown;
    }

    /// @inheritdoc BaseHook
    function getHookPermissions() public pure override returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: false,
            afterInitialize: false,
            beforeAddLiquidity: true, // snapshot + Syndicate add rules
            afterAddLiquidity: true, // deal history: tokens in
            beforeRemoveLiquidity: true, // snapshot + action validation
            afterRemoveLiquidity: true, // deal history: tokens out, fees, close
            beforeSwap: true, // snapshot only
            afterSwap: false,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }
}
