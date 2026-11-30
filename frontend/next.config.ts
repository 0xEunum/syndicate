import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // wagmi's Base Account connector lazily imports @base-org/account, which pulls in Coinbase's CDP SDK and
    // its uninstalled x402 payment packages. Syndicate doesn't offer that connector, so the package resolves
    // to an empty module instead of breaking the build.
    resolveAlias: {
      "@base-org/account": "./src/lib/empty-module.ts",
    },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
