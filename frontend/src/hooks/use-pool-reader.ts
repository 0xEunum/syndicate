"use client";

import { useChainId, usePublicClient } from "wagmi";

import { getDeployment } from "@/config/deployments";
import { extsloadAbi, extsloadReader, stateViewAbi, stateViewReader, type PoolReader } from "@/lib/liquidity";

/** The right reader for the chain: Uniswap's StateView where it's deployed, direct storage reads on Anvil. */
export function usePoolReader(): PoolReader | undefined {
  const chainId = useChainId();
  const client = usePublicClient({ chainId });
  const deployment = getDeployment(chainId);
  if (!client || !deployment) return undefined;
  const stateView = deployment.stateView;
  if (stateView) {
    return stateViewReader({
      slot0: async (poolId) => {
        const [sqrtPriceX96, tick] = await client.readContract({ address: stateView, abi: stateViewAbi, functionName: "getSlot0", args: [poolId] });
        return { sqrtPriceX96, tick };
      },
      liquidity: (poolId) => client.readContract({ address: stateView, abi: stateViewAbi, functionName: "getLiquidity", args: [poolId] }),
      tickLiquidityNets: async (poolId, ticks) => {
        // One Multicall3 round trip for every tick in the window.
        const results = await client.multicall({
          allowFailure: false,
          contracts: ticks.map((tick) => ({ address: stateView, abi: stateViewAbi, functionName: "getTickLiquidity", args: [poolId, tick] }) as const),
        });
        return results.map((r) => r[1]);
      },
    });
  }
  return extsloadReader((slots) =>
    client.readContract({ address: deployment.poolManager, abi: extsloadAbi, functionName: "extsload", args: [slots] }),
  );
}

