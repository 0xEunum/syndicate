import type { Address } from "viem";

import { env } from "@/config/env";
import type { PoolKey } from "@/lib/uniswap";
import { foundry } from "wagmi/chains";

/** One chain's Syndicate deployment and its demo pool. */
export type Deployment = {
  poolManager: Address;
  swapRouter: Address; // Uniswap's PoolSwapTest, used by the Swap page
  hook: Address;
  router: Address;
  orderBook: Address;
  /** The demo pool's tokens. Which one is currency0 depends on the addresses; read it from the pool key. */
  weth: Address;
  usdc: Address;
  /** The demo pool's fee (pips) and tick spacing. */
  poolFee: number;
  tickSpacing: number;
  /**
   * Uniswap's StateView (read-only lens) for pool depth charts. Set on chains where Uniswap deploys it
   * (Unichain Sepolia 0xc199F1072a74D4e905ABa1A84d9a45E2546B6222, Base Sepolia 0x571291b572ed32ce6751a2Cb2486EbEe8DEfB9B4,
   * see contracts/script/config/uniswap-v4.json). On Anvil it's absent and the app reads storage directly.
   */
  stateView?: Address;
  /** Block the deployment started at, so event queries don't scan the whole chain. */
  fromBlock: bigint;
};

/**
 * Deployments per chain id. Anvil addresses come from `forge script script/DeploySyndicate.s.sol` on a fresh
 * Anvil with the default account (deterministic, so they're the same on every fresh deploy).
 * Testnet entries are added after the real deployment.
 */
export const deployments: Partial<Record<number, Deployment>> = {
  [foundry.id]: {
    poolManager: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    swapRouter: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
    hook: "0x39Ee1EeaA3Bb4B25A4251929EACb2382298f4f80",
    router: "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9",
    orderBook: "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707",
    weth: "0x2279B7A0a67DB372996a5FaB50D91eAA73d2eBe6",
    usdc: "0x8A791620dd6260079BF849Dc5567aDC3F2FdC318",
    poolFee: 3000,
    tickSpacing: 60,
    fromBlock: 0n,
  },
  // 1301 (Unichain Sepolia): { ..., stateView: "0xc199F1072a74D4e905ABa1A84d9a45E2546B6222" } after the testnet deployment
  // 84532 (Base Sepolia): { ..., stateView: "0x571291b572ed32ce6751a2Cb2486EbEe8DEfB9B4" } after the testnet deployment
};


/** The demo pool's key: tokens sorted by address, as Uniswap v4 requires. */
export function demoPoolKey(d: Deployment): PoolKey {
  const wethIs0 = d.weth.toLowerCase() < d.usdc.toLowerCase();
  return {
    currency0: wethIs0 ? d.weth : d.usdc,
    currency1: wethIs0 ? d.usdc : d.weth,
    fee: d.poolFee,
    tickSpacing: d.tickSpacing,
    hooks: d.hook,
  };
}

export function getDeployment(chainId: number | undefined): Deployment | undefined {
  if (chainId === undefined) return undefined;
  // The local chain only exists when it's enabled (development); production builds never use it.
  if (chainId === foundry.id && !env.localChainEnabled) return undefined;
  return deployments[chainId];
}
