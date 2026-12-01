import { erc20Abi, type Address, type Hash } from "viem";

import type { TokenInfo } from "@/hooks/use-market";
import type { FlowStep } from "@/hooks/use-tx-flow";
import { formatToken } from "@/lib/format";
import type { wagmiConfig } from "@/lib/wagmi";

/** A chain the app supports (what wagmi's useChainId returns). */
type ChainId = (typeof wagmiConfig)["chains"][number]["id"];

/** The app's writeContractAsync (from hooks/use-write-contract), as flow steps call it. */
type Write = (params: {
  address: Address;
  abi: typeof erc20Abi;
  functionName: "approve";
  args: readonly [Address, bigint];
  chainId: ChainId;
}) => Promise<Hash>;

/**
 * "Allow mUSDC": an exact-amount approval, so the spender can take this much and nothing more.
 * `spenderName` finishes "Lets … take exactly 25,000 mUSDC", e.g. "the Syndicate router".
 */
export function approvalStep(o: { token: TokenInfo; amount: bigint; spender: Address; spenderName: string; chainId: ChainId; write: Write }): FlowStep {
  const amount = formatToken(o.amount, o.token.decimals, o.token.symbol);
  return {
    label: `Allow ${o.token.symbol}`,
    detail: `Lets ${o.spenderName} take exactly ${amount} for this. Nothing more.`,
    pending: `Allowing ${o.token.symbol}…`,
    send: () => o.write({ address: o.token.address, abi: erc20Abi, functionName: "approve", args: [o.spender, o.amount], chainId: o.chainId }),
  };
}
