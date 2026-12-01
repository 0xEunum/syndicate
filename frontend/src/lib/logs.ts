/**
 * Event-log scanning that works within any RPC's block-range limit.
 *
 * Most RPCs cap eth_getLogs ranges (Alchemy free: 10 blocks, Unichain's public RPC: 1,000, Base's: 200,
 * PublicNode: 50,000). There's no indexer, so the app scans from the deployment block in chunks:
 *  - chunk size starts large and shrinks to whatever limit the RPC's error message names (remembered per chain);
 *  - each scan's results are cached, so a refresh only fetches blocks it hasn't seen.
 */

const DEFAULT_RANGE = 50_000n;
const CONCURRENCY = 3;
const MAX_CHUNKS = 2_000;

/** Learned range limit per chain id. */
const limits = new Map<number, bigint>();
/** Scan results per query: the last block covered and every log up to it. */
const cache = new Map<string, { to: bigint; logs: unknown[] }>();

function errorText(err: unknown) {
  const e = err as { message?: string; details?: string; shortMessage?: string };
  return [e?.details, e?.shortMessage, e?.message].filter(Boolean).join(" ");
}

function isRateLimit(err: unknown) {
  return /rate.?limit|\b429\b|too many requests/i.test(errorText(err));
}

/** If an RPC error is about the block range, the largest range it allows (or undefined if it doesn't say). */
function rangeLimitFrom(err: unknown): { isRange: boolean; limit?: bigint } {
  const text = errorText(err);
  // Rate limits aren't range limits: splitting would only make them worse.
  if (isRateLimit(err) || !/range|blocks/i.test(text)) return { isRange: false };
  // Decimal numbers that aren't part of a hex value, e.g. "50000" in "exceed maximum block range: 50000".
  const nums = [...text.matchAll(/(?<![0-9a-fx])\d[\d,]*(?![0-9a-fx])/gi)]
    .map((m) => Number(m[0].replace(/,/g, "")))
    .filter((n) => n >= 10 && n <= 10_000_000);
  return { isRange: true, limit: nums.length ? BigInt(Math.min(...nums)) : undefined };
}

async function inPool<T>(tasks: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]();
      }
    }),
  );
  return out;
}

/**
 * Every log from `fromBlock` to the latest block, fetched in chunks that fit the RPC's limit.
 * `key` identifies the query (chain, contract, event, filters) for caching.
 */
export async function scanLogs<T>({
  key,
  chainId,
  fromBlock,
  latestBlock,
  fetch,
}: {
  key: string;
  chainId: number;
  fromBlock: bigint;
  latestBlock: () => Promise<bigint>;
  fetch: (from: bigint, to: bigint) => Promise<T[]>;
}): Promise<T[]> {
  const hit = cache.get(key) as { to: bigint; logs: T[] } | undefined;
  const start = hit ? hit.to + 1n : fromBlock;
  const latest = await latestBlock();
  if (start > latest) return hit?.logs ?? [];

  const fetchRange = async (from: bigint, to: bigint, attempt = 0): Promise<T[]> => {
    try {
      return await fetch(from, to);
    } catch (err) {
      // Rate limited: wait and retry a few times (0.6s, 1.2s, 2.4s) rather than failing the page.
      if (isRateLimit(err) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
        return fetchRange(from, to, attempt + 1);
      }
      const { isRange, limit } = rangeLimitFrom(err);
      const size = to - from + 1n;
      if (!isRange || size <= 1n) throw err;
      const smaller = limit !== undefined && limit < size ? limit : size / 2n;
      limits.set(chainId, smaller);
      const parts: (() => Promise<T[]>)[] = [];
      for (let a = from; a <= to; a += smaller) {
        const b = a + smaller - 1n > to ? to : a + smaller - 1n;
        parts.push(() => fetchRange(a, b));
      }
      if (parts.length > MAX_CHUNKS) {
        throw new Error("This RPC's log-range limit is too small to scan the deployment's history. Use a different RPC.");
      }
      return (await inPool(parts)).flat();
    }
  };

  const size = limits.get(chainId) ?? DEFAULT_RANGE;
  const chunks: (() => Promise<T[]>)[] = [];
  for (let a = start; a <= latest; a += size) {
    const b = a + size - 1n > latest ? latest : a + size - 1n;
    chunks.push(() => fetchRange(a, b));
  }
  if (chunks.length > MAX_CHUNKS) {
    throw new Error("This RPC's log-range limit is too small to scan the deployment's history. Use a different RPC.");
  }
  const fresh = (await inPool(chunks)).flat();
  const logs = [...(hit?.logs ?? []), ...fresh];
  cache.set(key, { to: latest, logs });
  return logs;
}
