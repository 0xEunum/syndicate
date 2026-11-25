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

/// @notice Labels the router attaches (via hookData) to every PoolManager call it makes on a Syndicate position.
/// The hook only trusts these labels when `sender == router`, and every router call must carry one (rules are
/// mandatory, never opt-in). See DESIGN_PROBLEMS.md P11 / P17.
enum Action {
    NONE,
    MATCH, // add: a new deal's first liquidity
    SWAP, // swap: rebalancing / match swap to the range's token mix
    POKE, // remove 0: collect fees
    REBALANCE_REMOVE, // remove: leave the old range
    REBALANCE_ADD, // add: enter the new range (hook enforces rebalance caps, P13)
    WITHDRAW, // remove: Bob's partial withdrawal (threshold still met)
    CLOSE_ALEX_EXIT, // remove: Alex exits, deal closes
    CLOSE_BOB, // remove: Bob closes the deal voluntarily
    CLOSE_AUTO_EXIT // remove: Bob's withdrawal broke the safety threshold, deal force-closed

}

/// @notice Why a deal closed, as recorded in the deal history (P17).
enum ExitReason {
    OPEN,
    ALEX_EXIT,
    BOB_CLOSED,
    AUTO_EXIT
}

/**
 * @title SyndicateHookData
 * @author Muzammil (Eunum)
 * @notice Encodes and decodes the label the router attaches to every PoolManager call:
 * abi.encode(Action, dealId, manager).
 */
library SyndicateHookData {
    function encode(Action action, uint256 dealId, address manager) internal pure returns (bytes memory) {
        return abi.encode(action, dealId, manager);
    }

    function decode(bytes calldata data) internal pure returns (Action action, uint256 dealId, address manager) {
        (action, dealId, manager) = abi.decode(data, (Action, uint256, address));
    }
}
