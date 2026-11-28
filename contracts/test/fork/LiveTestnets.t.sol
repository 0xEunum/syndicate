// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {DealFlow} from "../utils/DealFlow.sol";

/**
 * @notice Deploys Syndicate with the real script against the official Uniswap v4 PoolManager on a live testnet
 * fork, then runs a deal. Skipped when the network's RPC URL isn't set in `.env`.
 * Run only these: `forge test --match-path "test/fork/*"`.
 */
abstract contract LiveTestnetFork is DealFlow {
    function _rpcEnvVar() internal pure virtual returns (string memory);
    function _expectedPoolManager() internal pure virtual returns (address);

    function setUp() public override {
        string memory rpc = vm.envOr(_rpcEnvVar(), string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        super.setUp();
    }

    function test_fork_usesOfficialPoolManager() public view {
        assertEq(address(manager), _expectedPoolManager());
    }

    function test_fork_dealRuns() public {
        _runDeal();
    }

    function test_fork_orderFillRuns() public {
        _runOrderFill();
    }
}

contract UnichainSepoliaForkTest is LiveTestnetFork {
    function _rpcEnvVar() internal pure override returns (string memory) {
        return "UNICHAIN_SEPOLIA_RPC_URL";
    }

    function _expectedPoolManager() internal pure override returns (address) {
        return 0x00B036B58a818B1BC34d502D3fE730Db729e62AC;
    }
}

contract BaseSepoliaForkTest is LiveTestnetFork {
    function _rpcEnvVar() internal pure override returns (string memory) {
        return "BASE_SEPOLIA_RPC_URL";
    }

    function _expectedPoolManager() internal pure override returns (address) {
        return 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408;
    }
}
