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

import {Script} from "forge-std/Script.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";

error HelperConfig__UnsupportedChain(uint256 chainId);

/**
 * @title HelperConfig
 * @notice Entry point for every Syndicate deployment: detects the network from `block.chainid` and returns the
 * Uniswap v4 contracts and hook parameters to use there.
 *  - Unichain Sepolia (1301) and Base Sepolia (84532): the official Uniswap deployments, read from
 *    `script/config/uniswap-v4.json`.
 *  - Anvil (31337): deploys a fresh PoolManager and the v4 test routers (no official deployment exists locally).
 */
contract HelperConfig is Script {
    /*//////////////////////////////////////////////////////////////
                            TYPE DECLARATIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @notice Everything a deployment needs for one network.
     * @param poolManager The Uniswap v4 PoolManager.
     * @param modifyLiquidityRouter Uniswap's PoolModifyLiquidityTest, used to seed the demo pool.
     * @param swapRouter Uniswap's PoolSwapTest, used for demo swaps.
     * @param maxSqrtPriceDeviationBps Hook cap on sqrtPrice deviation from the block-start snapshot (P13).
     * @param rebalanceCooldown Hook cooldown between rebalances of one deal, in seconds (P13).
     */
    struct NetworkConfig {
        address poolManager;
        address modifyLiquidityRouter;
        address swapRouter;
        uint16 maxSqrtPriceDeviationBps;
        uint32 rebalanceCooldown;
    }

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint256 public constant ANVIL_CHAIN_ID = 31337;
    uint256 public constant UNICHAIN_SEPOLIA_CHAIN_ID = 1301;
    uint256 public constant BASE_SEPOLIA_CHAIN_ID = 84532;

    /// @dev Official v4 addresses per chain, verified on-chain when the file was written.
    string private constant UNISWAP_V4_CONFIG_PATH = "script/config/uniswap-v4.json";

    /// @dev 100 bps on sqrtPrice ≈ 2% on price.
    uint16 private constant MAX_SQRT_PRICE_DEVIATION_BPS = 100;
    /// @dev Short on testnets so the demo can show several rebalances.
    uint32 private constant TESTNET_REBALANCE_COOLDOWN = 5 minutes;
    uint32 private constant ANVIL_REBALANCE_COOLDOWN = 1 minutes;

    NetworkConfig private s_activeConfig;

    /*//////////////////////////////////////////////////////////////
                                FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev Resolves the active network's config once, at construction.
    constructor() {
        if (block.chainid == ANVIL_CHAIN_ID) {
            s_activeConfig = _createAnvilConfig();
        } else if (block.chainid == UNICHAIN_SEPOLIA_CHAIN_ID || block.chainid == BASE_SEPOLIA_CHAIN_ID) {
            s_activeConfig = _readTestnetConfig(block.chainid);
        } else {
            revert HelperConfig__UnsupportedChain(block.chainid);
        }
    }

    /*//////////////////////////////////////////////////////////////
                            INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev Anvil has no official v4 deployment: deploy a PoolManager and the two v4 test routers.
    function _createAnvilConfig() internal returns (NetworkConfig memory) {
        vm.startBroadcast();
        // Protocol-fee owner of the local PoolManager: the broadcasting account. (In a script, msg.sender here is
        // the script contract; tx.origin is the broadcaster. Not used for any authorization in Syndicate.)
        PoolManager poolManager = new PoolManager(tx.origin);
        PoolModifyLiquidityTest modifyLiquidityRouter = new PoolModifyLiquidityTest(poolManager);
        PoolSwapTest swapRouter = new PoolSwapTest(poolManager);
        vm.stopBroadcast();

        return NetworkConfig({
            poolManager: address(poolManager),
            modifyLiquidityRouter: address(modifyLiquidityRouter),
            swapRouter: address(swapRouter),
            maxSqrtPriceDeviationBps: MAX_SQRT_PRICE_DEVIATION_BPS,
            rebalanceCooldown: ANVIL_REBALANCE_COOLDOWN
        });
    }

    /*//////////////////////////////////////////////////////////////
                    INTERNAL & PRIVATE VIEW & PURE FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev Reads the official Uniswap v4 deployment for a testnet from the JSON config.
    function _readTestnetConfig(uint256 chainId) internal view returns (NetworkConfig memory) {
        string memory json = vm.readFile(UNISWAP_V4_CONFIG_PATH);
        string memory prefix = string.concat("$['", vm.toString(chainId), "']");
        return NetworkConfig({
            poolManager: vm.parseJsonAddress(json, string.concat(prefix, ".PoolManager")),
            modifyLiquidityRouter: vm.parseJsonAddress(json, string.concat(prefix, ".PoolModifyLiquidityTest")),
            swapRouter: vm.parseJsonAddress(json, string.concat(prefix, ".PoolSwapTest")),
            maxSqrtPriceDeviationBps: MAX_SQRT_PRICE_DEVIATION_BPS,
            rebalanceCooldown: TESTNET_REBALANCE_COOLDOWN
        });
    }

    /*//////////////////////////////////////////////////////////////
                    EXTERNAL & PUBLIC VIEW & PURE FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @notice The active network's config.
     * @return The network config.
     */
    function getConfig() external view returns (NetworkConfig memory) {
        return s_activeConfig;
    }
}
