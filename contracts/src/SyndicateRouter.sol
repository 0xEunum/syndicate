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

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TransientStateLibrary} from "@uniswap/v4-core/src/libraries/TransientStateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";
import {CurrencySettler} from "@openzeppelin/uniswap-hooks/utils/CurrencySettler.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {SyndicateHook} from "./SyndicateHook.sol";
import {Action, SyndicateHookData} from "./libraries/SyndicateTypes.sol";
import {PriceMath} from "./libraries/PriceMath.sol";

error SyndicateRouter__NotPoolManager();
error SyndicateRouter__WrongHook();
error SyndicateRouter__NativeCurrencyUnsupported();
error SyndicateRouter__InvalidParams();
error SyndicateRouter__NotAlex();
error SyndicateRouter__NotBob();
error SyndicateRouter__OrderNotOpen(uint256 orderId);
error SyndicateRouter__OrderVersionChanged(uint32 expected, uint32 actual);
error SyndicateRouter__DealNotOpen(uint256 dealId);
error SyndicateRouter__RatioTooLow(uint256 bobValue, uint256 requiredValue);
error SyndicateRouter__PoolLiquidityTooLow(uint128 liquidity, uint128 required);
error SyndicateRouter__InsufficientLiquidity(uint128 liquidity, uint128 minLiquidity);

/**
 * @title SyndicateRouter
 * @author Muzammil (Eunum)
 * @notice Peer-to-peer co-investment for Uniswap v4 liquidity. A passive LP (Alex) posts an order with his own
 * terms; an experienced LP (Bob) can manage Alex's capital only by putting his own capital into the same v4
 * position, at Alex's minimum ratio.
 * @notice This contract keeps the books: orders and escrow, one v4 position per deal (salt = dealId), each party's
 * shares, the fee split and claimable balances. SyndicateHook enforces the rules on every pool action.
 * @dev Invariant: token balance ≥ open order escrows + deal idle balances + all claimable balances.
 * Every PoolManager call is labelled for the hook (see `Action`). ERC-20 pools only.
 */
contract SyndicateRouter is IUnlockCallback, ReentrancyGuardTransient {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using TransientStateLibrary for IPoolManager;
    using CurrencySettler for Currency;
    using SafeERC20 for IERC20;

    /*//////////////////////////////////////////////////////////////
                            TYPE DECLARATIONS
    //////////////////////////////////////////////////////////////*/

    enum OrderStatus {
        NONE,
        OPEN,
        MATCHED,
        CANCELLED
    }

    /**
     * @notice An order's terms. Every value is Alex's choice and editable until a match.
     * @param cutBps Share of Alex's fees paid to Bob (1_000 = 10%).
     * @param minRatioBps Minimum value Bob must bring, relative to Alex's (40_000 = 4:1). Bob may bring more.
     * @param thresholdBps Auto-exit if Bob's shares would fall below this share of the ratio (8_000 = 80%).
     * @param minPoolLiquidity Floor on the pool's block-start active liquidity (P10).
     */
    struct Terms {
        uint16 cutBps;
        uint32 minRatioBps;
        uint16 thresholdBps;
        uint128 minPoolLiquidity;
    }

    /**
     * @notice A posted order with Alex's escrowed tokens.
     * @param deposit0 True if Alex escrowed currency0, false for currency1.
     * @param version Bumped on every edit; a match must name the version it saw (P16).
     */
    struct Order {
        address alex;
        OrderStatus status;
        bool deposit0;
        uint32 version;
        uint128 amount;
        Terms terms;
        PoolKey key;
    }

    /**
     * @notice A live co-investment: one v4 position shared by Alex and Bob.
     * @dev Shares are fixed units; the position's liquidity is split pro-rata by them (P6, P9).
     * `idle0`/`idle1` are leftover dust owned pro-rata (P14).
     */
    struct Deal {
        address alex;
        address bob;
        bool open;
        uint16 cutBps;
        uint32 minRatioBps;
        uint16 thresholdBps;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        uint128 alexShares;
        uint128 bobShares;
        uint128 idle0;
        uint128 idle1;
        PoolKey key;
    }

    /// @dev Inputs to the shared swap-and-add path (a struct keeps the stack shallow).
    struct AddParams {
        uint256 dealId;
        uint256 amount0;
        uint256 amount1;
        int24 tickLower;
        int24 tickUpper;
        uint128 minLiquidity;
        Action action;
    }

    /// @dev Operations dispatched inside `unlockCallback`.
    enum Op {
        MATCH,
        REBALANCE,
        POKE,
        WITHDRAW,
        CLOSE
    }

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint16 private constant BPS = 10_000;
    /// @dev Reference liquidity used to read a range's token mix.
    uint128 private constant UNIT_LIQUIDITY = 1e18;

    IPoolManager private immutable i_poolManager;
    SyndicateHook private immutable i_hook;

    uint256 private s_nextOrderId = 1;
    uint256 private s_nextDealId = 1;
    mapping(uint256 orderId => Order order) internal s_orders;
    mapping(uint256 dealId => Deal deal) internal s_deals;
    mapping(address user => mapping(Currency currency => uint256 amount)) internal s_claimable;

    /*//////////////////////////////////////////////////////////////
                                EVENTS
    //////////////////////////////////////////////////////////////*/

    event OrderCreated(uint256 indexed orderId, address indexed alex, PoolId indexed poolId, bool deposit0, uint128 amount);
    event OrderEdited(uint256 indexed orderId, uint32 version, Terms terms);
    event OrderCancelled(uint256 indexed orderId);
    event DealMatched(
        uint256 indexed dealId, uint256 indexed orderId, address indexed bob, uint128 liquidity, uint128 alexShares, uint128 bobShares
    );
    event DealRebalanced(uint256 indexed dealId, int24 tickLower, int24 tickUpper, uint128 liquidity);
    event FeesSplit(uint256 indexed dealId, uint256 alex0, uint256 alex1, uint256 bob0, uint256 bob1);
    event BobWithdrew(uint256 indexed dealId, uint128 shares);
    event DealClosed(uint256 indexed dealId, Action reason);
    event Claimed(address indexed user, Currency indexed currency, uint256 amount);

    /*//////////////////////////////////////////////////////////////
                                MODIFIERS
    //////////////////////////////////////////////////////////////*/

    modifier onlyPoolManager() {
        if (msg.sender != address(i_poolManager)) revert SyndicateRouter__NotPoolManager();
        _;
    }

    /*//////////////////////////////////////////////////////////////
                                FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @param poolManager The Uniswap v4 PoolManager.
     * @param hook The SyndicateHook that Syndicate pools are created with.
     */
    constructor(IPoolManager poolManager, SyndicateHook hook) {
        i_poolManager = poolManager;
        i_hook = hook;
    }

    /*//////////////////////////////////////////////////////////////
                            EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @notice Posts an order, escrowing one of the pool's two tokens (P15).
     * @dev Amounts are in tokens: there is no oracle. The received amount is measured (fee-on-transfer safe).
     * @param key A pool created with the SyndicateHook (ERC-20 pair).
     * @param deposit0 True to escrow currency0, false for currency1.
     * @param amount The amount to escrow.
     * @param terms Alex's terms.
     * @return orderId The new order's id.
     */
    function createOrder(PoolKey calldata key, bool deposit0, uint128 amount, Terms calldata terms)
        external
        nonReentrant
        returns (uint256 orderId)
    {
        if (address(key.hooks) != address(i_hook)) revert SyndicateRouter__WrongHook();
        if (key.currency0.isAddressZero()) revert SyndicateRouter__NativeCurrencyUnsupported();
        if (amount == 0) revert SyndicateRouter__InvalidParams();
        _validateTerms(terms);

        uint128 received = _pull(deposit0 ? key.currency0 : key.currency1, msg.sender, amount);

        orderId = s_nextOrderId++;
        Order storage order = s_orders[orderId];
        order.alex = msg.sender;
        order.status = OrderStatus.OPEN;
        order.deposit0 = deposit0;
        order.amount = received;
        order.terms = terms;
        order.key = key;
        emit OrderCreated(orderId, msg.sender, key.toId(), deposit0, received);
    }

    /**
     * @notice Replaces an open order's terms. Bumps `version`, so a match signed against the old terms reverts.
     * @param orderId The order.
     * @param terms The new terms.
     */
    function editOrder(uint256 orderId, Terms calldata terms) external {
        Order storage order = _openOrder(orderId);
        if (order.alex != msg.sender) revert SyndicateRouter__NotAlex();
        _validateTerms(terms);
        order.terms = terms;
        order.version++;
        emit OrderEdited(orderId, order.version, terms);
    }

    /**
     * @notice Cancels an open order and refunds the escrow.
     * @param orderId The order.
     */
    function cancelOrder(uint256 orderId) external nonReentrant {
        Order storage order = _openOrder(orderId);
        if (order.alex != msg.sender) revert SyndicateRouter__NotAlex();
        order.status = OrderStatus.CANCELLED;
        Currency currency = order.deposit0 ? order.key.currency0 : order.key.currency1;
        IERC20(Currency.unwrap(currency)).safeTransfer(msg.sender, order.amount);
        emit OrderCancelled(orderId);
    }

    /**
     * @notice Matches an order with Bob's own capital, in one transaction (P15): values both deposits at the
     * block-start price, checks Alex's ratio and liquidity floor, swaps to the range's token mix in the same pool,
     * and adds one shared position. Shares follow the value each party contributed.
     * @param orderId The order.
     * @param expectedVersion The order version Bob saw; reverts if Alex edited it since (P16).
     * @param bobAmount0 Bob's currency0 contribution.
     * @param bobAmount1 Bob's currency1 contribution.
     * @param tickLower The range's lower tick.
     * @param tickUpper The range's upper tick.
     * @param minLiquidity Bob's slippage limit: the minimum liquidity the position must get.
     * @return dealId The new deal's id.
     */
    function matchOrder(
        uint256 orderId,
        uint32 expectedVersion,
        uint128 bobAmount0,
        uint128 bobAmount1,
        int24 tickLower,
        int24 tickUpper,
        uint128 minLiquidity
    ) external nonReentrant returns (uint256 dealId) {
        Order storage order = _openOrder(orderId);
        if (order.version != expectedVersion) revert SyndicateRouter__OrderVersionChanged(expectedVersion, order.version);
        if (tickLower >= tickUpper) revert SyndicateRouter__InvalidParams();

        (uint256 total0, uint256 total1, uint256 alexValue, uint256 bobValue) =
            _collectAndValue(order, bobAmount0, bobAmount1);

        order.status = OrderStatus.MATCHED;
        dealId = _openDealFromOrder(order, tickLower, tickUpper);

        bytes memory result = i_poolManager.unlock(abi.encode(Op.MATCH, dealId, abi.encode(total0, total1, minLiquidity)));
        _finalizeMatch(dealId, orderId, result, alexValue, bobValue);
    }

    /**
     * @notice Moves the deal to a new range (P5, P14): remove, collect and split fees, swap to the new mix, add.
     * @dev The hook enforces the caps Bob can't override (P13): range contains the price, cooldown, price close to
     * the block-start price.
     * @param dealId The deal.
     * @param tickLower The new range's lower tick.
     * @param tickUpper The new range's upper tick.
     * @param minLiquidity Bob's slippage limit.
     */
    function rebalance(uint256 dealId, int24 tickLower, int24 tickUpper, uint128 minLiquidity) external nonReentrant {
        Deal storage deal = _openDeal(dealId);
        if (deal.bob != msg.sender) revert SyndicateRouter__NotBob();
        if (tickLower >= tickUpper) revert SyndicateRouter__InvalidParams();
        i_poolManager.unlock(abi.encode(Op.REBALANCE, dealId, abi.encode(tickLower, tickUpper, minLiquidity)));
    }

    /**
     * @notice Collects the deal's accrued fees and splits them into claimable balances. Anyone may call.
     * @param dealId The deal.
     */
    function collectFees(uint256 dealId) external nonReentrant {
        _openDeal(dealId);
        i_poolManager.unlock(abi.encode(Op.POKE, dealId, bytes("")));
    }

    /**
     * @notice Bob withdraws some of his shares. If that would break Alex's safety threshold, the whole deal is
     * closed instead and both parties are paid out (Rule 2, P9): Bob's own withdrawal is the trigger.
     * @param dealId The deal.
     * @param shares The shares to withdraw.
     */
    function bobWithdraw(uint256 dealId, uint128 shares) external nonReentrant {
        Deal storage deal = _openDeal(dealId);
        if (deal.bob != msg.sender) revert SyndicateRouter__NotBob();
        if (shares == 0 || shares > deal.bobShares) revert SyndicateRouter__InvalidParams();

        if (_meetsThreshold(deal.bobShares - shares, deal.alexShares, deal.minRatioBps, deal.thresholdBps)) {
            i_poolManager.unlock(abi.encode(Op.WITHDRAW, dealId, abi.encode(shares)));
            emit BobWithdrew(dealId, shares);
        } else {
            i_poolManager.unlock(abi.encode(Op.CLOSE, dealId, abi.encode(Action.CLOSE_AUTO_EXIT)));
        }
    }

    /**
     * @notice Bob ends the deal voluntarily; both parties are paid out.
     * @param dealId The deal.
     */
    function bobClose(uint256 dealId) external nonReentrant {
        Deal storage deal = _openDeal(dealId);
        if (deal.bob != msg.sender) revert SyndicateRouter__NotBob();
        i_poolManager.unlock(abi.encode(Op.CLOSE, dealId, abi.encode(Action.CLOSE_BOB)));
    }

    /**
     * @notice Alex's unconditional exit (Rule 3): the deal closes and both parties are paid out.
     * @param dealId The deal.
     */
    function alexExit(uint256 dealId) external nonReentrant {
        Deal storage deal = _openDeal(dealId);
        if (deal.alex != msg.sender) revert SyndicateRouter__NotAlex();
        i_poolManager.unlock(abi.encode(Op.CLOSE, dealId, abi.encode(Action.CLOSE_ALEX_EXIT)));
    }

    /**
     * @notice Withdraws the caller's claimable balance of one currency. Nothing is ever pushed (P7).
     * @param currency The currency to claim.
     * @return amount The amount sent.
     */
    function claim(Currency currency) external nonReentrant returns (uint256 amount) {
        amount = s_claimable[msg.sender][currency];
        if (amount == 0) return 0;
        s_claimable[msg.sender][currency] = 0;
        IERC20(Currency.unwrap(currency)).safeTransfer(msg.sender, amount);
        emit Claimed(msg.sender, currency, amount);
    }

    /**
     * @notice PoolManager callback. Runs the requested operation, then settles the net token movement.
     * @dev Only reachable through this contract's own `unlock` calls.
     * @param data abi.encode(Op, dealId, args).
     * @return result Operation-specific return data.
     */
    function unlockCallback(bytes calldata data) external onlyPoolManager returns (bytes memory result) {
        (Op op, uint256 dealId, bytes memory args) = abi.decode(data, (Op, uint256, bytes));
        Deal storage deal = s_deals[dealId];

        if (op == Op.MATCH) {
            AddParams memory p;
            (p.amount0, p.amount1, p.minLiquidity) = abi.decode(args, (uint256, uint256, uint128));
            (p.dealId, p.tickLower, p.tickUpper, p.action) = (dealId, deal.tickLower, deal.tickUpper, Action.MATCH);
            (uint128 liquidity, uint256 left0, uint256 left1) = _swapToMixAndAdd(deal, p);
            result = abi.encode(liquidity, left0, left1);
        } else if (op == Op.REBALANCE) {
            AddParams memory p;
            (p.tickLower, p.tickUpper, p.minLiquidity) = abi.decode(args, (int24, int24, uint128));
            (p.dealId, p.action) = (dealId, Action.REBALANCE_ADD);
            (p.amount0, p.amount1) = _removeAndSplitFees(deal, dealId, deal.liquidity, Action.REBALANCE_REMOVE);
            p.amount0 += deal.idle0;
            p.amount1 += deal.idle1;
            (uint128 liquidity, uint256 left0, uint256 left1) = _swapToMixAndAdd(deal, p);
            deal.tickLower = p.tickLower;
            deal.tickUpper = p.tickUpper;
            deal.liquidity = liquidity;
            deal.idle0 = uint128(left0);
            deal.idle1 = uint128(left1);
            emit DealRebalanced(dealId, p.tickLower, p.tickUpper, liquidity);
        } else if (op == Op.POKE) {
            _removeAndSplitFees(deal, dealId, 0, Action.POKE);
        } else if (op == Op.WITHDRAW) {
            uint128 shares = abi.decode(args, (uint128));
            uint128 liquidityOut =
                uint128(FullMath.mulDiv(deal.liquidity, shares, uint256(deal.alexShares) + deal.bobShares));
            (uint256 p0, uint256 p1) = _removeAndSplitFees(deal, dealId, liquidityOut, Action.WITHDRAW);
            s_claimable[deal.bob][deal.key.currency0] += p0;
            s_claimable[deal.bob][deal.key.currency1] += p1;
            deal.liquidity -= liquidityOut;
            deal.bobShares -= shares;
        } else {
            Action reason = abi.decode(args, (Action));
            (uint256 p0, uint256 p1) = _removeAndSplitFees(deal, dealId, deal.liquidity, reason);
            _payOutPrincipal(deal, p0 + deal.idle0, p1 + deal.idle1);
            deal.liquidity = 0;
            deal.idle0 = 0;
            deal.idle1 = 0;
            deal.open = false;
            emit DealClosed(dealId, reason);
        }

        _settleAll(deal.key);
    }

    /*//////////////////////////////////////////////////////////////
                            INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @dev Pulls Bob's tokens and values both deposits at the hook's block-start snapshot (P10, P15); checks Alex's
     * liquidity floor and minimum ratio.
     * @return total0 Combined currency0 for the position.
     * @return total1 Combined currency1 for the position.
     * @return alexValue Alex's deposit in token1 units.
     * @return bobValue Bob's deposit in token1 units.
     */
    function _collectAndValue(Order storage order, uint128 bobAmount0, uint128 bobAmount1)
        internal
        returns (uint256 total0, uint256 total1, uint256 alexValue, uint256 bobValue)
    {
        PoolKey memory key = order.key;
        bobAmount0 = _pull(key.currency0, msg.sender, bobAmount0);
        bobAmount1 = _pull(key.currency1, msg.sender, bobAmount1);
        uint256 alex0 = order.deposit0 ? order.amount : 0;
        uint256 alex1 = order.deposit0 ? 0 : order.amount;

        SyndicateHook.Snapshot memory snap = i_hook.snapshot(key);
        if (snap.liquidity < order.terms.minPoolLiquidity) {
            revert SyndicateRouter__PoolLiquidityTooLow(snap.liquidity, order.terms.minPoolLiquidity);
        }
        alexValue = PriceMath.valueInToken1(alex0, alex1, snap.sqrtPriceX96);
        bobValue = PriceMath.valueInToken1(bobAmount0, bobAmount1, snap.sqrtPriceX96);
        uint256 required = FullMath.mulDiv(alexValue, order.terms.minRatioBps, BPS);
        if (bobValue < required || alexValue == 0) revert SyndicateRouter__RatioTooLow(bobValue, required);

        total0 = alex0 + bobAmount0;
        total1 = alex1 + bobAmount1;
    }

    /// @dev Creates the deal from the order; the order's terms are locked into the deal.
    function _openDealFromOrder(Order storage order, int24 tickLower, int24 tickUpper) internal returns (uint256 dealId) {
        dealId = s_nextDealId++;
        Deal storage deal = s_deals[dealId];
        deal.alex = order.alex;
        deal.bob = msg.sender;
        deal.open = true;
        deal.cutBps = order.terms.cutBps;
        deal.minRatioBps = order.terms.minRatioBps;
        deal.thresholdBps = order.terms.thresholdBps;
        deal.tickLower = tickLower;
        deal.tickUpper = tickUpper;
        deal.key = order.key;
    }

    /// @dev Records liquidity, shares (by value contributed, so swap costs are shared pro-rata) and leftover dust.
    function _finalizeMatch(uint256 dealId, uint256 orderId, bytes memory result, uint256 alexValue, uint256 bobValue)
        internal
    {
        (uint128 liquidity, uint256 left0, uint256 left1) = abi.decode(result, (uint128, uint256, uint256));
        uint128 alexShares = uint128(FullMath.mulDiv(liquidity, alexValue, alexValue + bobValue));
        Deal storage deal = s_deals[dealId];
        deal.liquidity = liquidity;
        deal.alexShares = alexShares;
        deal.bobShares = liquidity - alexShares;
        deal.idle0 = uint128(left0);
        deal.idle1 = uint128(left1);
        emit DealMatched(dealId, orderId, msg.sender, liquidity, alexShares, liquidity - alexShares);
    }

    /**
     * @dev Removes `liquidity` from the deal's position (0 = poke), splits the realized fees (P1, P4) and returns
     * the principal. Runs inside `unlock`.
     */
    function _removeAndSplitFees(Deal storage deal, uint256 dealId, uint128 liquidity, Action action)
        internal
        returns (uint256 principal0, uint256 principal1)
    {
        (BalanceDelta callerDelta, BalanceDelta fees) = i_poolManager.modifyLiquidity(
            deal.key,
            ModifyLiquidityParams({
                tickLower: deal.tickLower,
                tickUpper: deal.tickUpper,
                liquidityDelta: -int256(uint256(liquidity)),
                salt: bytes32(dealId)
            }),
            SyndicateHookData.encode(action, dealId, deal.bob)
        );
        _splitFees(deal, dealId, uint256(int256(fees.amount0())), uint256(int256(fees.amount1())));
        principal0 = uint256(int256(callerDelta.amount0() - fees.amount0()));
        principal1 = uint256(int256(callerDelta.amount1() - fees.amount1()));
    }

    /**
     * @dev The shared "swap to the range's mix, then add" path for match and rebalance (P14, P15). Runs inside
     * `unlock`.
     * @return liquidity The liquidity added.
     * @return left0 Leftover currency0 (dust).
     * @return left1 Leftover currency1 (dust).
     */
    function _swapToMixAndAdd(Deal storage deal, AddParams memory p)
        internal
        returns (uint128 liquidity, uint256 left0, uint256 left1)
    {
        PoolKey memory key = deal.key;
        uint160 sqrtA = TickMath.getSqrtPriceAtTick(p.tickLower);
        uint160 sqrtB = TickMath.getSqrtPriceAtTick(p.tickUpper);

        _swapToMix(key, deal.bob, p, sqrtA, sqrtB);

        (uint160 sqrtP,,,) = i_poolManager.getSlot0(key.toId());
        liquidity = LiquidityAmounts.getLiquidityForAmounts(sqrtP, sqrtA, sqrtB, p.amount0, p.amount1);
        if (liquidity < p.minLiquidity || liquidity == 0) {
            revert SyndicateRouter__InsufficientLiquidity(liquidity, p.minLiquidity);
        }

        (BalanceDelta callerDelta,) = i_poolManager.modifyLiquidity(
            key,
            ModifyLiquidityParams({
                tickLower: p.tickLower,
                tickUpper: p.tickUpper,
                liquidityDelta: int256(uint256(liquidity)),
                salt: bytes32(p.dealId)
            }),
            SyndicateHookData.encode(p.action, p.dealId, deal.bob)
        );
        left0 = _applyDelta(p.amount0, callerDelta.amount0());
        left1 = _applyDelta(p.amount1, callerDelta.amount1());
    }

    /// @dev Swaps in the deal's own pool so `p.amount0/1` match the range's mix; updates them in place.
    function _swapToMix(PoolKey memory key, address bob, AddParams memory p, uint160 sqrtA, uint160 sqrtB) internal {
        (bool zeroForOne, uint256 amountIn) = _swapNeeded(key.toId(), p.amount0, p.amount1, sqrtA, sqrtB);
        if (amountIn == 0) return;
        BalanceDelta swapDelta = i_poolManager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            SyndicateHookData.encode(Action.SWAP, p.dealId, bob)
        );
        p.amount0 = _applyDelta(p.amount0, swapDelta.amount0());
        p.amount1 = _applyDelta(p.amount1, swapDelta.amount1());
    }

    /// @dev Splits fees pro-rata by shares, then moves Alex's cut to Bob (P1).
    function _splitFees(Deal storage deal, uint256 dealId, uint256 fees0, uint256 fees1) internal {
        if (fees0 == 0 && fees1 == 0) return;
        uint256 totalShares = uint256(deal.alexShares) + deal.bobShares;
        uint256 alex0 = _alexNetFee(fees0, deal.alexShares, totalShares, deal.cutBps);
        uint256 alex1 = _alexNetFee(fees1, deal.alexShares, totalShares, deal.cutBps);
        s_claimable[deal.alex][deal.key.currency0] += alex0;
        s_claimable[deal.alex][deal.key.currency1] += alex1;
        s_claimable[deal.bob][deal.key.currency0] += fees0 - alex0;
        s_claimable[deal.bob][deal.key.currency1] += fees1 - alex1;
        emit FeesSplit(dealId, alex0, alex1, fees0 - alex0, fees1 - alex1);
    }

    /// @dev Credits principal (and idle dust) pro-rata by shares to both parties.
    function _payOutPrincipal(Deal storage deal, uint256 amount0, uint256 amount1) internal {
        uint256 totalShares = uint256(deal.alexShares) + deal.bobShares;
        uint256 alex0 = FullMath.mulDiv(amount0, deal.alexShares, totalShares);
        uint256 alex1 = FullMath.mulDiv(amount1, deal.alexShares, totalShares);
        s_claimable[deal.alex][deal.key.currency0] += alex0;
        s_claimable[deal.alex][deal.key.currency1] += alex1;
        s_claimable[deal.bob][deal.key.currency0] += amount0 - alex0;
        s_claimable[deal.bob][deal.key.currency1] += amount1 - alex1;
    }

    /// @dev Net settlement with the PoolManager for both currencies.
    function _settleAll(PoolKey memory key) internal {
        _settle(key.currency0);
        _settle(key.currency1);
    }

    /// @dev Pays what this contract owes the PoolManager, or takes what it is owed.
    function _settle(Currency currency) internal {
        int256 delta = i_poolManager.currencyDelta(address(this), currency);
        if (delta < 0) currency.settle(i_poolManager, address(this), uint256(-delta), false);
        else if (delta > 0) currency.take(i_poolManager, address(this), uint256(delta), false);
    }

    /// @dev Balance-diff pull: returns the amount actually received (fee-on-transfer safe).
    function _pull(Currency currency, address from, uint128 amount) internal returns (uint128) {
        if (amount == 0) return 0;
        IERC20 token = IERC20(Currency.unwrap(currency));
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(from, address(this), amount);
        return uint128(token.balanceOf(address(this)) - before);
    }

    /*//////////////////////////////////////////////////////////////
                    INTERNAL & PRIVATE VIEW & PURE FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev Returns an open order or reverts.
    function _openOrder(uint256 orderId) internal view returns (Order storage order) {
        order = s_orders[orderId];
        if (order.status != OrderStatus.OPEN) revert SyndicateRouter__OrderNotOpen(orderId);
    }

    /// @dev Returns an open deal or reverts.
    function _openDeal(uint256 dealId) internal view returns (Deal storage deal) {
        deal = s_deals[dealId];
        if (!deal.open) revert SyndicateRouter__DealNotOpen(dealId);
    }

    /**
     * @dev Which token to sell, and how much, so the holdings match the range's token mix at the current price.
     * @return zeroForOne True to sell currency0.
     * @return amountIn Exact input to sell (0 = no swap needed).
     */
    function _swapNeeded(PoolId poolId, uint256 amount0, uint256 amount1, uint160 sqrtA, uint160 sqrtB)
        internal
        view
        returns (bool zeroForOne, uint256 amountIn)
    {
        (uint160 sqrtP,,,) = i_poolManager.getSlot0(poolId);
        (uint256 r0, uint256 r1) = _amountsForLiquidity(sqrtP, sqrtA, sqrtB, UNIT_LIQUIDITY);
        uint256 unitValue = PriceMath.valueInToken1(r0, r1, sqrtP);
        uint256 totalValue = PriceMath.valueInToken1(amount0, amount1, sqrtP);
        if (unitValue == 0 || totalValue == 0) return (false, 0);

        uint256 target0 = FullMath.mulDiv(r0, totalValue, unitValue);
        if (amount0 > target0) return (true, amount0 - target0);
        uint256 target1 = FullMath.mulDiv(r1, totalValue, unitValue);
        if (amount1 > target1) return (false, amount1 - target1);
        return (false, 0);
    }

    /// @dev Reverts on invalid terms: cut ≤ 100%, Bob brings at least as much as Alex (≥ 1:1), threshold in (0, 100%].
    function _validateTerms(Terms calldata terms) internal pure {
        if (terms.cutBps > BPS || terms.minRatioBps < BPS || terms.thresholdBps == 0 || terms.thresholdBps > BPS) {
            revert SyndicateRouter__InvalidParams();
        }
    }

    /// @dev Token amounts backing `liquidity` in [sqrtA, sqrtB] at price sqrtP.
    function _amountsForLiquidity(uint160 sqrtP, uint160 sqrtA, uint160 sqrtB, uint128 liquidity)
        internal
        pure
        returns (uint256 amount0, uint256 amount1)
    {
        if (sqrtP <= sqrtA) {
            amount0 = SqrtPriceMath.getAmount0Delta(sqrtA, sqrtB, liquidity, false);
        } else if (sqrtP < sqrtB) {
            amount0 = SqrtPriceMath.getAmount0Delta(sqrtP, sqrtB, liquidity, false);
            amount1 = SqrtPriceMath.getAmount1Delta(sqrtA, sqrtP, liquidity, false);
        } else {
            amount1 = SqrtPriceMath.getAmount1Delta(sqrtA, sqrtB, liquidity, false);
        }
    }

    /// @dev Alex's fee share after the cut: pro-rata gross × (1 − cut).
    function _alexNetFee(uint256 fees, uint256 alexShares, uint256 totalShares, uint16 cutBps)
        internal
        pure
        returns (uint256)
    {
        uint256 alexGross = FullMath.mulDiv(fees, alexShares, totalShares);
        return alexGross - FullMath.mulDiv(alexGross, cutBps, BPS);
    }

    /// @dev P9: bobShares / alexShares ≥ minRatio × threshold (both set by Alex).
    function _meetsThreshold(uint256 bobShares, uint256 alexShares, uint32 minRatioBps, uint16 thresholdBps)
        internal
        pure
        returns (bool)
    {
        return bobShares * BPS * BPS >= alexShares * minRatioBps * thresholdBps;
    }

    /// @dev Applies a signed PoolManager delta to an unsigned running amount.
    function _applyDelta(uint256 amount, int128 delta) internal pure returns (uint256) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return delta >= 0 ? amount + uint128(delta) : amount - uint128(-delta);
    }

    /*//////////////////////////////////////////////////////////////
                    EXTERNAL & PUBLIC VIEW & PURE FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @notice An order.
     * @param orderId The order.
     * @return The order.
     */
    function getOrder(uint256 orderId) external view returns (Order memory) {
        return s_orders[orderId];
    }

    /**
     * @notice A deal's live state.
     * @param dealId The deal.
     * @return The deal.
     */
    function getDeal(uint256 dealId) external view returns (Deal memory) {
        return s_deals[dealId];
    }

    /**
     * @notice A user's claimable balance of one currency.
     * @param user The user.
     * @param currency The currency.
     * @return The claimable amount.
     */
    function getClaimable(address user, Currency currency) external view returns (uint256) {
        return s_claimable[user][currency];
    }

    /// @notice The id the next order will get.
    function getNextOrderId() external view returns (uint256) {
        return s_nextOrderId;
    }

    /// @notice The id the next deal will get.
    function getNextDealId() external view returns (uint256) {
        return s_nextDealId;
    }

    /// @notice The Uniswap v4 PoolManager.
    function getPoolManager() external view returns (IPoolManager) {
        return i_poolManager;
    }

    /// @notice The SyndicateHook that Syndicate pools are created with.
    function getHook() external view returns (SyndicateHook) {
        return i_hook;
    }

    /**
     * @notice Bob's break-even cut (P3): his share of the block-start active liquidity if he joined alone, in bps.
     * Bob gains from an order only if its cut is above this.
     * @param key The pool.
     * @param bobLiquidity The liquidity Bob's capital would provide.
     * @return The break-even cut in bps.
     */
    function breakEvenCutBps(PoolKey calldata key, uint128 bobLiquidity) external view returns (uint256) {
        if (bobLiquidity == 0) return 0;
        uint128 active = i_hook.peekSnapshot(key.toId()).liquidity;
        return FullMath.mulDiv(bobLiquidity, BPS, uint256(active) + bobLiquidity);
    }

    /**
     * @notice Bob's approximate yield boost from an order across his capital: cut ÷ ratio (P12), in bps.
     * @param orderId The order.
     * @return The yield boost in bps.
     */
    function yieldBoostBps(uint256 orderId) external view returns (uint256) {
        Terms storage terms = s_orders[orderId].terms;
        return FullMath.mulDiv(terms.cutBps, BPS, terms.minRatioBps);
    }
}
