"use client";

import { useCallback } from "react";
import { useAccount, useConfig, useWriteContract as useWagmiWriteContract } from "wagmi";
import { getPublicClient } from "wagmi/actions";

/**
 * wagmi's useWriteContract, but every write is checked through the app's RPC before the wallet sees it.
 *
 * Without this the wallet estimates gas itself, and when the call would revert some wallets (MetaMask) fall back
 * to a huge gas limit that the chain then rejects ("gas limit too high"), hiding the contract's real error. Here a
 * revert throws the contract's own error (shown in plain words by describeError), and a call that would succeed
 * goes to the wallet with a known gas limit: the estimate plus 20%.
 */
export function useWriteContract() {
  const config = useConfig();
  const { address } = useAccount();
  const { writeContractAsync: write, ...rest } = useWagmiWriteContract();

  const writeContractAsync = useCallback(
    async (params: Parameters<typeof write>[0]) => {
      const client = getPublicClient(config, { chainId: params.chainId });
      if (!client || !address) return write(params);
      // Reverts here with the contract's error, before anything reaches the wallet.
      const gas = await client.estimateContractGas({ ...(params as Parameters<typeof client.estimateContractGas>[0]), account: address });
      return write({ ...params, gas: (gas * 6n) / 5n } as Parameters<typeof write>[0]);
    },
    [config, address, write],
  );

  return { ...rest, writeContractAsync };
}
