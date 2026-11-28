// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PriceMath} from "../../src/libraries/PriceMath.sol";
import {DealFlow} from "../utils/DealFlow.sol";

/// @notice The deploy script produces a correctly wired, usable system on Anvil (chain id 31337).
contract DeploySyndicateTest is DealFlow {
    function test_deploy_wiresHookAndRouter() public view {
        assertEq(hook.getRouter(), address(router));
        assertEq(router.getOrderBook(), address(orderBook));
        assertEq(address(orderBook.getRouter()), address(router));
        assertEq(address(orderBook.getHook()), address(hook));
        assertEq(hook.getDeployer(), address(this));
        assertEq(address(router.getHook()), address(hook));
        assertEq(address(router.getPoolManager()), address(manager));
        assertEq(hook.getMaxSqrtPriceDeviationBps(), d.config.maxSqrtPriceDeviationBps);
        assertEq(hook.getRebalanceCooldown(), d.config.rebalanceCooldown);
    }

    function test_deploy_hookAddressEncodesItsPermissions() public view {
        // beforeAddLiquidity (11), afterAddLiquidity (10), beforeRemoveLiquidity (9), afterRemoveLiquidity (8),
        // beforeSwap (7); every other flag bit is clear.
        assertEq(uint160(address(hook)) & 0x3fff, uint160(0x0F80));
    }

    function test_deploy_demoPoolInitializedAndSeeded() public view {
        assertEq(address(key.hooks), address(hook));
        assertEq(weth.decimals(), 18);
        assertEq(usdc.decimals(), 6);
        assertGt(hook.peekSnapshot(poolId).liquidity, 0, "seeded");

        // 1 mWETH ≈ 2,500 mUSDC at the block-start price, whichever token sorts first.
        uint160 sqrtP = hook.peekSnapshot(poolId).sqrtPriceX96;
        uint256 usdcPerWeth =
            usdcIs0 ? PriceMath.token1InToken0(1e18, sqrtP) : PriceMath.token0InToken1(1e18, sqrtP);
        assertApproxEqRel(usdcPerWeth, 2_500e6, 0.001e18);
    }

    function test_deploy_dealRunsOnDemoPool() public {
        _runDeal();
    }

    function test_deploy_orderFillRunsOnDemoPool() public {
        _runOrderFill();
    }
}
