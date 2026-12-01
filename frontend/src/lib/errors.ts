import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  parseAbi,
  UserRejectedRequestError,
  type Hex,
} from "viem";

import { syndicateHookAbi, syndicateOrderBookAbi, syndicateRouterAbi } from "@/generated/contracts";

/** Uniswap v4 wraps a hook's revert in this PoolManager error; the hook's own error is inside `reason`. */
const v4ErrorsAbi = parseAbi(["error WrappedError(address target, bytes4 selector, bytes reason, bytes details)"]);
const allErrorsAbi = [...syndicateRouterAbi, ...syndicateOrderBookAbi, ...syndicateHookAbi, ...v4ErrorsAbi];

/** The contracts' custom errors, in plain words for the person who hit them. */
const MESSAGES: Record<string, string> = {
  // Router
  SyndicateRouter__FeeAboveLimit: "The manager raised the fee above your limit. Review the new fee and try again.",
  SyndicateRouter__BelowMinimumJoin: "That's below this Syndicate's minimum to join.",
  SyndicateRouter__CapacityReached: "This Syndicate is full: the manager's share would drop below their floor. Try a smaller amount.",
  SyndicateRouter__SharesBelowMinimum: "The price moved more than your slippage allows. Try again.",
  SyndicateRouter__InsufficientShares: "You don't have that many shares in this Syndicate.",
  SyndicateRouter__InsufficientLiquidity: "The price moved more than your slippage allows. Try again.",
  SyndicateRouter__SyndicateNotOpen: "This Syndicate is closed.",
  SyndicateRouter__NotLeader: "Only this Syndicate's manager can do that.",
  SyndicateRouter__InvalidParams: "Some of the values aren't valid. Check the form.",
  // Hook
  SyndicateHook__PriceDeviation:
    "The price moved more than 2% in this block. This protects you from a manipulated price. Try again in a few seconds.",
  SyndicateHook__RangeExcludesPrice: "The new range has to include today's price.",
  SyndicateHook__RebalanceCooldown: "Rebalance cooldown: wait a few minutes and try again.",
  // Order book
  SyndicateOrderBook__OrderVersionChanged: "The order changed while you were filling it. Review the new terms.",
  SyndicateOrderBook__SkinBelowOrder: "Your floor is below what this order requires.",
  SyndicateOrderBook__ManagerAmountBelowOrder: "Your capital is below what this order requires.",
  SyndicateOrderBook__PoolLiquidityTooLow: "The pool is thinner than this order allows.",
  SyndicateOrderBook__NotOrderOwner: "Only the order's owner can do that.",
  SyndicateOrderBook__OrderNotOpen: "This order has already been filled or cancelled.",
  SyndicateHook__SyndicateNotOpen: "This Syndicate is closed.",
  SyndicateRouter__WrongHook: "That pool doesn't use the Syndicate hook.",
  SyndicateOrderBook__WrongHook: "That pool doesn't use the Syndicate hook.",
};

/** Decodes revert data to an error name, unwrapping v4's WrappedError to reach a hook's own error. */
function errorNameFrom(data: Hex | undefined): string | undefined {
  if (!data || data === "0x") return undefined;
  try {
    const decoded = decodeErrorResult({ abi: allErrorsAbi, data });
    if (decoded.errorName === "WrappedError") {
      return errorNameFrom((decoded.args as readonly unknown[])[2] as Hex) ?? "WrappedError";
    }
    return decoded.errorName;
  } catch {
    return undefined;
  }
}

/** A short, human message for any error from a wallet or contract call. */
export function describeError(error: unknown): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "You cancelled it in your wallet.";
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      const name =
        reverted.data?.errorName === "WrappedError" || !reverted.data?.errorName
          ? errorNameFrom(reverted.raw)
          : reverted.data.errorName;
      if (name && MESSAGES[name]) return MESSAGES[name];
      if (name) return `The contract rejected it (${name}).`;
      if (reverted.reason) return reverted.reason;
    }
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}
