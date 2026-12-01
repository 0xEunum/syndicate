import { erc20Abi } from "viem";

/** Demo tokens are standard ERC-20s plus a public `mint` (testnet faucet). */
export const mockErc20Abi = [
  ...erc20Abi,
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
] as const;
