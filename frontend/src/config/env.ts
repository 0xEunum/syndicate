/**
 * App settings from environment variables (see .env.example).
 *
 * Development (`pnpm dev`) offers the local Anvil chain alongside the testnets; a production build
 * (`pnpm build` / `pnpm start`) offers only Unichain Sepolia and Base Sepolia. Set
 * NEXT_PUBLIC_ENABLE_LOCAL_CHAIN to override either way.
 */
const isProductionBuild = process.env.NODE_ENV === "production";

export const env = {
  /** Offer the local Anvil chain (31337). */
  localChainEnabled: process.env.NEXT_PUBLIC_ENABLE_LOCAL_CHAIN
    ? process.env.NEXT_PUBLIC_ENABLE_LOCAL_CHAIN === "true"
    : !isProductionBuild,
  anvilRpcUrl: process.env.NEXT_PUBLIC_ANVIL_RPC_URL || "http://127.0.0.1:8545",
  /** Optional: a dedicated RPC (Alchemy, Infura…). Empty uses the chain's public RPC. */
  unichainSepoliaRpcUrl: process.env.NEXT_PUBLIC_UNICHAIN_SEPOLIA_RPC_URL || undefined,
  baseSepoliaRpcUrl: process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL || undefined,
  /** Optional: enables phone and QR-code wallets (free at cloud.reown.com). Extension wallets work without it. */
  walletConnectProjectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "",
} as const;
