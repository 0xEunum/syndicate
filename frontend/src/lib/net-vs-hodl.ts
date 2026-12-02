import { decodeEventLog, encodePacked, hexToBigInt, keccak256, pad, parseAbi, parseAbiItem, toHex, type Address, type Hash, type Hex } from "viem";

/**
 * A closed Syndicate's result vs simply holding, worked out from what actually moved, for display.
 *
 * Why not the hook's own `netVsHodl`: the hook counts "tokens in" as what entered the Uniswap position, so tokens
 * the router held as idle leftovers (after swapping a deposit into the range's mix) were never counted as in; a
 * later rebalance adds them to the position, they come out at close and look like profit. It also leaves out the
 * idle tokens paid to people who leave and at close. Shares, fees and payouts are unaffected (the router's books
 * are right); only this record is skewed. Fixing it in the contracts is a post-hackathon item.
 *
 * Here instead, valued at the price at the start of the closing block (as the hook does):
 *   in  = every token deposited into the router by the Syndicate's open, fill, joins and top-ups
 *         (ERC-20 transfers to the router in those transactions, other than from the PoolManager)
 *   out = what the position paid out on leaves and at close (from the hook's record), plus the idle tokens paid
 *         out with each leave and at close (router state just before each of those transactions), plus all fees
 */

export const transferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
export const routerSyndicateAbi = parseAbi([
  "function getSyndicate(uint256 syndicateId) view returns ((address leader, bool open, uint16 minSkinBps, int24 tickLower, int24 tickUpper, uint128 liquidity, uint128 totalShares, uint128 leaderShares, uint128 idle0, uint128 idle1, (uint16 cutBps, uint128 minJoinValue) publicTerms, uint256 accGross0X128, uint256 accGross1X128, uint256 closePerShare0X128, uint256 closePerShare1X128, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key))",
]);
const extsloadAbi = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);

/** One event of the Syndicate, as the app's event reader returns it (from the indexer or the RPC). */
export type SyndicateEvent = { blockNumber: bigint; logIndex: number; transactionHash: Hash };
export type LeftEvent = SyndicateEvent & { shares: bigint };

export type NetVsHodlInput = {
  syndicateId: bigint;
  poolId: Hex;
  token0: Address;
  token1: Address;
  router: Address;
  poolManager: Address;
  /** The hook's record: tokens the position paid out on leaves and at close, and every fee collected. */
  record: { amount0Out: bigint; amount1Out: bigint; fees0: bigint; fees1: bigint };
  /** Transactions that brought tokens in: the open (or the fill), every join and top-up. */
  depositTxs: Hash[];
  /** Leaves before the close (followers and the manager), with the shares they took out. */
  leavesBeforeClose: LeftEvent[];
  close: SyndicateEvent;
};

/** The reads it needs; any viem public client satisfies this. */
export type NetVsHodlClient = {
  getTransactionReceipt: (args: { hash: Hash }) => Promise<{ logs: { address: Address; topics: Hex[]; data: Hex }[] }>;
  readContract: (args: { address: Address; abi: unknown; functionName: string; args: readonly unknown[]; blockNumber?: bigint }) => Promise<unknown>;
};

const POOLS_SLOT = 6n;
const Q96 = 1n << 96n;

/** sqrtPriceX96 of a pool at the end of `blockNumber`, read from the PoolManager's storage (works on every chain). */
async function sqrtPriceAt(client: NetVsHodlClient, poolManager: Address, poolId: Hex, blockNumber: bigint): Promise<bigint> {
  const slot = keccak256(encodePacked(["bytes32", "uint256"], [poolId, POOLS_SLOT]));
  const word = (await client.readContract({
    address: poolManager,
    abi: extsloadAbi,
    functionName: "extsload",
    args: [pad(toHex(hexToBigInt(slot)), { size: 32 })],
    blockNumber,
  })) as Hex;
  return hexToBigInt(word) & ((1n << 160n) - 1n);
}

type SyndicateState = { idle0: bigint; idle1: bigint; totalShares: bigint };

async function syndicateAt(client: NetVsHodlClient, router: Address, id: bigint, blockNumber: bigint): Promise<SyndicateState> {
  const s = (await client.readContract({ address: router, abi: routerSyndicateAbi, functionName: "getSyndicate", args: [id], blockNumber })) as SyndicateState;
  return { idle0: s.idle0, idle1: s.idle1, totalShares: s.totalShares };
}

/**
 * The corrected result in raw token1 units (positive: beat holding), and its parts for checking.
 */
export async function netVsHodlRaw(client: NetVsHodlClient, input: NetVsHodlInput) {
  const router = input.router.toLowerCase();
  const pm = input.poolManager.toLowerCase();
  const t0 = input.token0.toLowerCase();
  const t1 = input.token1.toLowerCase();

  // Every read at once: deposit receipts, the router's state before each leave and the close, the close price.
  const [receipts, leaveStates, atClose, sqrtP] = await Promise.all([
    Promise.all([...new Set(input.depositTxs)].map((hash) => client.getTransactionReceipt({ hash }))),
    Promise.all(input.leavesBeforeClose.map((leave) => syndicateAt(client, input.router, input.syndicateId, leave.blockNumber - 1n))),
    syndicateAt(client, input.router, input.syndicateId, input.close.blockNumber - 1n),
    sqrtPriceAt(client, input.poolManager, input.poolId, input.close.blockNumber - 1n),
  ]);

  // In: tokens deposited into the router (not the router's own swaps or fee collection with the PoolManager).
  let in0 = 0n;
  let in1 = 0n;
  for (const receipt of receipts) {
    for (const log of receipt.logs) {
      const token = log.address.toLowerCase();
      if (token !== t0 && token !== t1) continue;
      try {
        const { args } = decodeEventLog({ abi: [transferEvent], data: log.data, topics: log.topics as [Hex, ...Hex[]] });
        if (args.to.toLowerCase() !== router || args.from.toLowerCase() === pm) continue;
        if (token === t0) in0 += args.value;
        else in1 += args.value;
      } catch {
        // Not a Transfer.
      }
    }
  }

  // Out: the position's payouts and fees (hook record), plus idle tokens paid with each leave and at close.
  let out0 = input.record.amount0Out + input.record.fees0;
  let out1 = input.record.amount1Out + input.record.fees1;
  input.leavesBeforeClose.forEach((leave, i) => {
    const s = leaveStates[i];
    if (s.totalShares === 0n) return;
    out0 += (s.idle0 * leave.shares) / s.totalShares;
    out1 += (s.idle1 * leave.shares) / s.totalShares;
  });
  out0 += atClose.idle0;
  out1 += atClose.idle1;

  // Both valued at the start of the closing block, in token1: value = amount0 · price + amount1.
  const value1 = (a0: bigint, a1: bigint) => (a0 * sqrtP * sqrtP) / (Q96 * Q96) + a1;
  const net = value1(out0, out1) - value1(in0, in1);
  return { net, in0, in1, out0, out1, sqrtP };
}
