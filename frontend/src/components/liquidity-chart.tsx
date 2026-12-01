"use client";

import { useQuery } from "@tanstack/react-query";
import { formatUnits } from "viem";
import { useChainId } from "wagmi";

import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { PoolPricing } from "@/hooks/use-market";
import { formatPrice, formatUsd } from "@/lib/format";
import { usePoolReader } from "@/hooks/use-pool-reader";
import { readLiquidityDistribution } from "@/lib/liquidity";
import { baseIs0, tickToUsd } from "@/lib/setup";
import { amountsForLiquidity, poolIdOf, sqrtPriceAtTick } from "@/lib/uniswap";
import { cn } from "@/lib/utils";

const BARS = 40;

type LiquidityChartProps = {
  pool: PoolPricing;
  /** The range to highlight (a Syndicate's, or the one being chosen). */
  tickLower: number;
  tickUpper: number;
  /** What the highlight is, for screen readers: "This Syndicate's range" / "Your range". */
  rangeLabel: string;
  className?: string;
};

/**
 * "Where the money sits": the pool's real liquidity at each price, with a range highlighted in magenta and today's
 * price as the bright bar. Prices run low to high left to right, whatever the token order.
 */
export function LiquidityChart({ pool, tickLower, tickUpper, rangeLabel, className }: LiquidityChartProps) {
  const chainId = useChainId();
  const reader = usePoolReader();
  const spacing = pool.key.tickSpacing;
  // No range (tickUpper <= tickLower) draws the pool alone, centred on the price.
  const hasRange = tickUpper > tickLower;

  // Window: the range and today's price, with as much room again on both sides.
  const lo = hasRange ? Math.min(tickLower, pool.tick) : pool.tick;
  const hi = hasRange ? Math.max(tickUpper, pool.tick) : pool.tick;
  const padding = hasRange ? Math.max(hi - lo, spacing * 10) : Math.max(2_400, spacing * 20);
  const fromTick = Math.floor((lo - padding) / spacing) * spacing;
  const toTick = Math.ceil((hi + padding) / spacing) * spacing;

  const poolId = poolIdOf(pool.key);
  const distribution = useQuery({
    queryKey: ["liquidity", chainId, poolId, fromTick, toTick],
    enabled: Boolean(reader),
    refetchInterval: 10_000,
    queryFn: () => readLiquidityDistribution(reader!, poolId, { tickSpacing: spacing, fromTick, toTick }),
  });

  if (!distribution.data) return <Skeleton className={cn("h-[150px] w-full rounded-xl", className)} />;

  // Group segments into bars; each bar shows the deepest liquidity inside it.
  const { segments, tick: liveTick } = distribution.data;
  const perBar = Math.max(1, Math.ceil(segments.length / BARS));
  const bars: { tickLower: number; tickUpper: number; liquidity: bigint }[] = [];
  for (let i = 0; i < segments.length; i += perBar) {
    const group = segments.slice(i, i + perBar);
    bars.push({
      tickLower: group[0].tickLower,
      tickUpper: group[group.length - 1].tickLower + spacing,
      liquidity: group.reduce((m, s) => (s.liquidity > m ? s.liquidity : m), 0n),
    });
  }
  if (!baseIs0(pool)) bars.reverse(); // a higher tick is a lower USD price when the base token is token1
  const max = bars.reduce((m, b) => (b.liquidity > m ? b.liquidity : m), 1n);

  const rangeLowUsd = Math.min(tickToUsd(pool, tickLower), tickToUsd(pool, tickUpper));
  const rangeHighUsd = Math.max(tickToUsd(pool, tickLower), tickToUsd(pool, tickUpper));
  const priceUsd = tickToUsd(pool, liveTick);

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div
        className="flex h-[120px] items-end gap-[3px]"
        role="img"
        aria-label={`Pool liquidity by price. ${rangeLabel}: ${formatPrice(rangeLowUsd)} to ${formatPrice(rangeHighUsd)}. Price now ${formatPrice(priceUsd)}. Bar height is the liquidity at that price.`}
      >
        {bars.map((b) => {
          const holdsPrice = liveTick >= b.tickLower && liveTick < b.tickUpper;
          const inRange = hasRange && b.tickUpper > tickLower && b.tickLower < tickUpper;
          const height = Number((b.liquidity * 1000n) / max) / 10;
          // Hover details: the band's prices and the liquidity in it, in dollars at today's price.
          const lowUsd = Math.min(tickToUsd(pool, b.tickLower), tickToUsd(pool, b.tickUpper));
          const highUsd = Math.max(tickToUsd(pool, b.tickLower), tickToUsd(pool, b.tickUpper));
          const held = amountsForLiquidity(pool.sqrtPriceX96, sqrtPriceAtTick(b.tickLower), sqrtPriceAtTick(b.tickUpper), b.liquidity);
          const bandUsd =
            Number(formatUnits(held.amount0, pool.token0.decimals)) * pool.usdPerToken0 +
            Number(formatUnits(held.amount1, pool.token1.decimals)) * pool.usdPerToken1;
          return (
            <Tooltip key={b.tickLower}>
              {/* The whole column is the hover target, so short bars are as easy to hover as tall ones. */}
              <TooltipTrigger
                render={<div className="group/bar flex h-full min-w-0 flex-1 cursor-default items-end" />}
                aria-hidden="true"
              >
                <div
                  className={cn(
                    "w-full rounded-t-[3px] transition-opacity group-hover/bar:opacity-80",
                    holdsPrice ? "bg-foreground" : inRange ? "bg-manager" : "bg-track group-hover/bar:bg-follower/60",
                  )}
                  style={{ height: `${Math.max(3, height)}%` }}
                />
              </TooltipTrigger>
              <TooltipContent className="flex-col items-start gap-0.5 px-3 py-2">
                <span className="font-medium">
                  {formatPrice(lowUsd)} to {formatPrice(highUsd)}
                </span>
                <span>{b.liquidity > 0n ? `About ${formatUsd(bandUsd)} of liquidity here` : "No liquidity here"}</span>
                {(holdsPrice || inRange) && (
                  <span className="opacity-80">{holdsPrice ? "Today's price is in this band" : rangeLabel}</span>
                )}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      <div className="flex justify-between gap-2 text-[13px] text-muted-foreground">
        <span>{hasRange ? `Low ${formatPrice(rangeLowUsd)}` : formatPrice(tickToUsd(pool, baseIs0(pool) ? fromTick : toTick))}</span>
        <span className="text-foreground">Price {formatPrice(priceUsd)}</span>
        <span>{hasRange ? `High ${formatPrice(rangeHighUsd)}` : formatPrice(tickToUsd(pool, baseIs0(pool) ? toTick : fromTick))}</span>
      </div>
    </div>
  );
}
