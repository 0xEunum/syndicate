/**
 * The Syndicate deployments this indexer follows. Addresses and start blocks come from
 * contracts/broadcast/DeploySyndicate.s.sol/<chainId>/run-latest.json. Keep in sync with
 * frontend/src/config/deployments.ts.
 */
export const DEPLOYMENTS = {
  unichainSepolia: {
    chainId: 1301,
    poolManager: "0x00B036B58a818B1BC34d502D3fE730Db729e62AC",
    hook: "0xbd1849333006a7c45315C181A8e0935fCA674f80",
    router: "0xc97FE5b087f87f861C1c4406BE3BDEdB3A253084",
    orderBook: "0x452A5709ed3dDDABfE0e0393f0ab5476e5f3105D",
    startBlock: 69243405,
  },
  baseSepolia: {
    chainId: 84532,
    poolManager: "0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408",
    hook: "0xFD2C0cD443A4B2cA2A2f9bB29f5f7939DD61Cf80",
    router: "0x69e3432F8B68D60126584DBf3a3B8e7b717cc32e",
    orderBook: "0xc7fa076d744D3C98B27c0Ca0998dD506Db0B3d61",
    startBlock: 65870639,
  },
} as const;

/** The Syndicate hook on each chain, to keep only pools that use it. */
export const HOOK_BY_CHAIN: Record<number, string> = Object.fromEntries(
  Object.values(DEPLOYMENTS).map((d) => [d.chainId, d.hook.toLowerCase()]),
);
