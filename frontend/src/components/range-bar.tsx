import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";

type RangeBarProps = {
  low: number;
  high: number;
  price: number;
  /** Token the prices are for, e.g. "mWETH". */
  symbol: string;
  className?: string;
};

/**
 * A price axis with the Syndicate's range highlighted and today's price marked.
 * The axis pads 15% around whichever is wider, the range or the price.
 */
export function RangeBar({ low, high, price, symbol, className }: RangeBarProps) {
  const min = Math.min(low, price) * 0.85;
  const max = Math.max(high, price) * 1.15;
  const at = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  const inRange = price >= low && price < high;

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div
        className="relative h-12"
        role="img"
        aria-label={`Range ${formatPrice(low)} to ${formatPrice(high)} per ${symbol}; price now ${formatPrice(price)}, ${inRange ? "in range" : "out of range"}`}
      >
        <div className="absolute inset-x-0 top-[22px] h-1 rounded-full bg-track" />
        <div
          className="absolute top-4 h-4 rounded-full bg-manager"
          style={{ left: at(low), width: `calc(${at(high)} - ${at(low)})` }}
        />
        <div className="absolute top-1 h-10 w-[3px] -translate-x-1/2 rounded-full bg-foreground" style={{ left: at(price) }} />
      </div>
      <div className="flex justify-between gap-2 text-[13px] text-muted-foreground">
        <span>Low {formatPrice(low)}</span>
        <span className="text-foreground">
          Price {formatPrice(price)} per {symbol}
        </span>
        <span>High {formatPrice(high)}</span>
      </div>
    </div>
  );
}
