/** Display formatting. Values arrive as plain numbers already converted from token units. */

const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });

/** $318,400, or $12.40 below $100, or $1.42M with `compactAbove`. */
/**
 * Amounts worth less than a cent: shown as $0.00, so nothing to collect or claim. Fees accrue in tiny fractions
 * (a little from every swap), and collecting a fraction of a cent costs more gas than it's worth.
 */
export const DUST_USD = 0.01;

export function formatUsd(value: number, { compactAbove = Infinity }: { compactAbove?: number } = {}) {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= compactAbove) return compact.format(value);
  return Math.abs(value) < 100 ? usd2.format(value) : usd0.format(value);
}

/** +$12,840 / −$1,140, with a real minus sign. */
export function formatSignedUsd(value: number) {
  if (!Number.isFinite(value)) return "—";
  const abs = formatUsd(Math.abs(value));
  if (value > 0) return `+${abs}`;
  if (value < 0) return `\u2212${abs}`;
  return abs;
}

/** Basis points to a percentage: 1500 → "15%", 1250 → "12.5%". */
export function formatBps(bps: number) {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

export function formatPct(value: number, digits = 0) {
  return `${value.toFixed(digits)}%`;
}

/** 0x3b9e…a417 */
export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** A token's price in dollars, with sensible precision: $60,000, $2,280, $15.20, $0.8032. */
export function formatPrice(value: number) {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1000) return usd0.format(value);
  if (value >= 1) return usd2.format(value);
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 }).format(value);
}

/** "1.9234 mWETH", "5,240.50 mUSDC": 4 decimals for 18-decimal tokens, 2 for stablecoin-style ones. */
export function formatToken(raw: bigint, decimals: number, symbol: string) {
  const value = Number(raw) / 10 ** decimals;
  const places = decimals > 6 ? 4 : 2;
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: places })} ${symbol}`;
}
