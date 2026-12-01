import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  coinbaseWallet,
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { createConfig, http } from "wagmi";
import { baseSepolia, foundry, unichainSepolia } from "wagmi/chains";

import { env } from "@/config/env";

/**
 * Chains Syndicate runs on. Unichain Sepolia and Base Sepolia use the official Uniswap v4 deployments; the local
 * Anvil chain is offered only when enabled (by default in development, never in a production build).
 * The first chain is the default before a wallet connects, so Anvil goes last: the testnets work without it.
 */
export const supportedChains = env.localChainEnabled
  ? ([unichainSepolia, baseSepolia, foundry] as const)
  : ([unichainSepolia, baseSepolia] as const);

// Browser-extension wallets work without WalletConnect. Phone and QR-code wallets need a project ID, so they're
// only offered when one is configured.
const wallets = env.walletConnectProjectId
  ? [metaMaskWallet, rabbyWallet, coinbaseWallet, walletConnectWallet]
  : [injectedWallet];

const connectors = connectorsForWallets([{ groupName: "Wallets", wallets }], {
  appName: "Syndicate",
  projectId: env.walletConnectProjectId || "syndicate-local",
});

export const wagmiConfig = createConfig({
  chains: supportedChains,
  connectors,
  ssr: true,
  transports: {
    [unichainSepolia.id]: http(env.unichainSepoliaRpcUrl),
    [baseSepolia.id]: http(env.baseSepoliaRpcUrl),
    [foundry.id]: http(env.anvilRpcUrl),
  },
});

/** Link to a transaction on the chain's block explorer, or undefined where there's none (Anvil). */
export function explorerTxUrl(chainId: number, hash: string): string | undefined {
  const chain = supportedChains.find((c) => c.id === chainId);
  const base = chain?.blockExplorers?.default.url;
  return base ? `${base.replace(/\/$/, "")}/tx/${hash}` : undefined;
}

/** Link to an address on the chain's block explorer, or undefined where there's none (Anvil). */
export function explorerAddressUrl(chainId: number, address: string): string | undefined {
  const chain = supportedChains.find((c) => c.id === chainId);
  const base = chain?.blockExplorers?.default.url;
  return base ? `${base.replace(/\/$/, "")}/address/${address}` : undefined;
}

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
