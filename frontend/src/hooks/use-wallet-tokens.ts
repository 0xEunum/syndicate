"use client";

import { erc20Abi, type Address } from "viem";
import { useAccount, useChainId, useReadContracts } from "wagmi";

import type { TokenInfo } from "@/hooks/use-market";

/** The connected wallet's balance of each token, and its allowance to `spender`. Refreshes every few seconds. */
export function useWalletTokens(tokens: TokenInfo[], spender: Address | undefined) {
  const chainId = useChainId();
  const { address: account } = useAccount();
  const reads = useReadContracts({
    contracts:
      account && spender
        ? tokens.flatMap((t) => [
            { address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [account], chainId } as const,
            { address: t.address, abi: erc20Abi, functionName: "allowance", args: [account, spender], chainId } as const,
          ])
        : [],
    query: { enabled: Boolean(account && spender), refetchInterval: 4_000 },
  });
  return tokens.map((t, i) => ({
    token: t,
    balance: (reads.data?.[i * 2]?.result as bigint | undefined) ?? 0n,
    allowance: (reads.data?.[i * 2 + 1]?.result as bigint | undefined) ?? 0n,
  }));
}
