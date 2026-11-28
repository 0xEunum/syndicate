// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {HelperConfig, HelperConfig__UnsupportedChain} from "../../script/HelperConfig.s.sol";

/// @notice HelperConfig picks the right v4 contracts per chain id.
contract HelperConfigTest is Test {
    function test_anvil_deploysLocalUniswap() public {
        HelperConfig.NetworkConfig memory c = new HelperConfig().getConfig();
        assertGt(c.poolManager.code.length, 0);
        assertGt(c.modifyLiquidityRouter.code.length, 0);
        assertGt(c.swapRouter.code.length, 0);
        assertEq(c.rebalanceCooldown, 1 minutes);
    }

    function test_unichainSepolia_readsOfficialAddresses() public {
        vm.chainId(1301);
        HelperConfig.NetworkConfig memory c = new HelperConfig().getConfig();
        assertEq(c.poolManager, 0x00B036B58a818B1BC34d502D3fE730Db729e62AC);
        assertEq(c.modifyLiquidityRouter, 0x5fa728C0A5cfd51BEe4B060773f50554c0C8A7AB);
        assertEq(c.swapRouter, 0x9140a78c1A137c7fF1c151EC8231272aF78a99A4);
        assertEq(c.rebalanceCooldown, 5 minutes);
    }

    function test_baseSepolia_readsOfficialAddresses() public {
        vm.chainId(84532);
        HelperConfig.NetworkConfig memory c = new HelperConfig().getConfig();
        assertEq(c.poolManager, 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408);
        assertEq(c.modifyLiquidityRouter, 0x37429cD17Cb1454C34E7F50b09725202Fd533039);
        assertEq(c.swapRouter, 0x8B5bcC363ddE2614281aD875bad385E0A785D3B9);
    }

    function test_unknownChain_reverts() public {
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(HelperConfig__UnsupportedChain.selector, 1));
        new HelperConfig();
    }
}
