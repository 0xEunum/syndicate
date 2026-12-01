"use client";

import { FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { PoolPricing } from "@/hooks/use-market";
import { formatPrice } from "@/lib/format";
import { poolIdOf } from "@/lib/uniswap";

/** "mWETH / mUSDC, 0.3% fee" */
export function poolName(pool: PoolPricing) {
  return `${pool.pairLabel}, ${pool.key.fee / 10_000}% fee`;
}

/** Pools sorted for choosing: the demo's main pool first, then by pair name and fee. */
export function sortPools(pools: PoolPricing[], preferredId?: string) {
  return [...pools].sort((a, b) => {
    if (preferredId && poolIdOf(a.key) === preferredId) return -1;
    if (preferredId && poolIdOf(b.key) === preferredId) return 1;
    return a.pairLabel.localeCompare(b.pairLabel) || a.key.fee - b.key.fee;
  });
}

/** Choose one of the pools that use the Syndicate hook, as its own step at the top of a form. */
export function PoolSelect({
  pools,
  value,
  onChange,
  description,
}: {
  pools: PoolPricing[];
  value: string;
  onChange: (poolId: string) => void;
  description?: string;
}) {
  const items = Object.fromEntries(pools.map((p) => [poolIdOf(p.key), poolName(p)]));
  const current = pools.find((p) => poolIdOf(p.key) === value);

  return (
    <section className="flex flex-col gap-4 rounded-2xl border bg-card p-6" aria-labelledby="pool-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="pool-heading" className="text-[22px] font-semibold">
          Pool
        </h2>
        <span className="text-[13px] text-muted-foreground">{pools.length} pools use the Syndicate hook</span>
      </div>
      <div className="flex flex-col gap-2">
        <FieldLabel htmlFor="pool-select" className="sr-only">
          Pool
        </FieldLabel>
        <Select items={items} value={value} onValueChange={(v) => v && onChange(v as string)}>
          <SelectTrigger
            id="pool-select"
            className="h-14 w-full rounded-xl px-4 font-heading text-lg font-medium data-[size=default]:h-14"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {pools.map((p) => (
                <SelectItem key={poolIdOf(p.key)} value={poolIdOf(p.key)} className="py-2.5">
                  <span className="flex w-full items-center justify-between gap-8">
                    <span className="font-medium">{poolName(p)}</span>
                    <span className="text-muted-foreground">
                      1 {p.baseToken.symbol} = {formatPrice(p.basePriceUsd)}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {current && (
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <span>
              <span className="text-muted-foreground">Price </span>1 {current.baseToken.symbol} = {formatPrice(current.basePriceUsd)}
            </span>
            <span>
              <span className="text-muted-foreground">Swap fee </span>
              {current.key.fee / 10_000}%, paid to LPs in range
            </span>
          </p>
        )}
        {description && <FieldDescription>{description}</FieldDescription>}
      </div>
    </section>
  );
}
