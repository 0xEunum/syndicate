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
/// mandatory, never opt-in). See DESIGN_PROBLEMS.md P11, P17, P19–P24.
enum Action {
    NONE,
    OPEN, // add: the leader opens a Syndicate (its first liquidity)
    JOIN, // add: a follower joins, or the leader tops up (P19)
    SWAP, // swap: to the range's token mix (open, join, rebalance)
    POKE, // remove 0: collect fees
    REBALANCE_REMOVE, // remove: leave the old range
    REBALANCE_ADD, // add: enter the new range (hook enforces rebalance caps, P13)
    LEAVE, // remove: a follower leaves, or the leader withdraws within his skin rule
    CLOSE_LEADER, // remove: the leader closes the Syndicate
    CLOSE_AUTO_EXIT // remove: the leader's withdrawal broke his skin rule; everyone is exited (P21)
}

/// @notice Why a Syndicate closed, as recorded in its history (P17, P24).
enum ExitReason {
    OPEN,
    LEADER_CLOSED,
    AUTO_EXIT
}

/**
 * @title SyndicateHookData
 * @author Muzammil Quraishi
 * @notice Encodes and decodes the label the router attaches to every PoolManager call:
 * abi.encode(Action, syndicateId, actor), where `actor` is the user the action is for (leader or follower).
 */
library SyndicateHookData {
    function encode(Action action, uint256 syndicateId, address actor) internal pure returns (bytes memory) {
        return abi.encode(action, syndicateId, actor);
    }

    function decode(bytes calldata data) internal pure returns (Action action, uint256 syndicateId, address actor) {
        (action, syndicateId, actor) = abi.decode(data, (Action, uint256, address));
    }
}
