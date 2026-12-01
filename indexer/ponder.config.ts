import { createConfig } from "ponder";

import { poolManagerAbi, syndicateOrderBookAbi, syndicateRouterAbi } from "./abis/syndicate";
import { DEPLOYMENTS } from "./src/deployments";

/**
 * One or more RPC URLs per chain, comma-separated. Ponder spreads requests across them, so pairing a provider
 * key (fast, but rate- and range-limited on free plans) with the chain's public RPC shares the load.
 */
function rpcs(value: string | undefined, fallback: string): string[] {
  const list = (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : [fallback];
}

const { unichainSepolia: uni, baseSepolia: base } = DEPLOYMENTS;

/**
 * Seconds of recent history Ponder treats as reorg-able. Ponder finds its "finalized" block with a binary search
 * that can probe blocks from the chain's start, which pruned public RPCs can't serve. 0 skips that search and
 * treats the latest block as final: fine on these L2 testnets (one sequencer, reorgs are very rare). With an
 * archive RPC (Alchemy, Infura), set PONDER_REORG_WINDOW=180 (Ponder's default) for full reorg safety.
 */
const reorgWindow = Number(process.env.PONDER_REORG_WINDOW ?? 0);

export default createConfig({
  chains: {
    unichainSepolia: {
      id: uni.chainId,
      rpc: rpcs(process.env.PONDER_RPC_URL_1301, "https://sepolia.unichain.org"),
      reorgWindow,
    },
    baseSepolia: {
      id: base.chainId,
      rpc: rpcs(process.env.PONDER_RPC_URL_84532, "https://base-sepolia-rpc.publicnode.com"),
      reorgWindow,
    },
  },
  contracts: {
    SyndicateRouter: {
      abi: syndicateRouterAbi,
      chain: {
        unichainSepolia: { address: uni.router, startBlock: uni.startBlock },
        baseSepolia: { address: base.router, startBlock: base.startBlock },
      },
    },
    SyndicateOrderBook: {
      abi: syndicateOrderBookAbi,
      chain: {
        unichainSepolia: { address: uni.orderBook, startBlock: uni.startBlock },
        baseSepolia: { address: base.orderBook, startBlock: base.startBlock },
      },
    },
    // Every pool initialized on Uniswap's PoolManager; the handler keeps only those using the Syndicate hook.
    PoolManager: {
      abi: poolManagerAbi,
      chain: {
        unichainSepolia: { address: uni.poolManager, startBlock: uni.startBlock },
        baseSepolia: { address: base.poolManager, startBlock: base.startBlock },
      },
    },
  },
});
