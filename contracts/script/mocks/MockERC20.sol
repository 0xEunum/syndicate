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

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockERC20
 * @notice Freely mintable demo token (e.g. mWETH, mUSDC) for Syndicate's demo pools on Anvil and testnets.
 * @dev Testnet only: anyone can mint, so judges and users can try Syndicate without faucets.
 */
contract MockERC20 is ERC20 {
    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    uint8 private immutable i_decimals;

    /*//////////////////////////////////////////////////////////////
                                FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /**
     * @param name Token name.
     * @param symbol Token symbol.
     * @param decimals_ Token decimals (18 for mWETH, 6 for mUSDC).
     */
    constructor(string memory name, string memory symbol, uint8 decimals_) ERC20(name, symbol) {
        i_decimals = decimals_;
    }

    /**
     * @notice Mints tokens to any address. Testnet faucet.
     * @param to Recipient.
     * @param amount Amount in the token's smallest unit.
     */
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /*//////////////////////////////////////////////////////////////
                    EXTERNAL & PUBLIC VIEW & PURE FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @inheritdoc ERC20
    function decimals() public view override returns (uint8) {
        return i_decimals;
    }
}
