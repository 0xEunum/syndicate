import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

/** Liquidity bars shaped like a pool's depth; bars 9 to 20 are the "range". */
const BARS = Array.from({ length: 30 }, (_, i) => 0.18 + 0.82 * Math.exp(-((i - 14) ** 2) / 40));
const RANGE = [9, 20];

/** A pool chart where the price has drifted out of the position's range: this page. */
function OutOfRange() {
  const w = 600;
  const h = 170;
  const step = w / BARS.length;
  return (
    <svg viewBox={`0 0 ${w} ${h + 34}`} className="w-full max-w-[600px]" role="img" aria-label="A price marker sitting outside a liquidity range">
      {BARS.map((v, i) => {
        const inRange = i >= RANGE[0] && i <= RANGE[1];
        const bh = v * (h - 20);
        return (
          <rect
            key={i}
            x={i * step + 2}
            y={h - bh}
            width={step - 4}
            height={bh}
            rx="3"
            className={inRange ? "fill-follower/70" : "fill-muted-foreground/25"}
          />
        );
      })}
      <line x1={RANGE[0] * step} x2={RANGE[0] * step} y1="6" y2={h} className="stroke-follower" strokeWidth="2" strokeDasharray="4 5" />
      <line x1={(RANGE[1] + 1) * step} x2={(RANGE[1] + 1) * step} y1="6" y2={h} className="stroke-follower" strokeWidth="2" strokeDasharray="4 5" />
      <line x1={27.5 * step} x2={27.5 * step} y1="0" y2={h} className="stroke-manager" strokeWidth="3" />
      <circle cx={27.5 * step} cy="6" r="6" className="fill-manager" />
      <text x={((RANGE[0] + RANGE[1] + 1) / 2) * step} y={h + 26} textAnchor="middle" className="fill-muted-foreground text-[15px]">
        Pages that exist
      </text>
      <text x={27.5 * step} y={h + 26} textAnchor="middle" className="fill-foreground text-[15px] font-medium">
        You
      </text>
    </svg>
  );
}

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center gap-8 px-4 py-16 text-center sm:py-24">
      <OutOfRange />
      <div className="flex flex-col items-center gap-3">
        <p className="font-heading text-sm font-medium tracking-[0.2em] text-highlight uppercase">Error 404</p>
        <h1 className="font-heading text-4xl font-semibold sm:text-5xl">This page is out of range</h1>
        <p className="max-w-[52ch] text-muted-foreground">
          The link may be mistyped or old, or the Syndicate or order it points to doesn&apos;t exist on this network.
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <Button render={<Link href="/app" />}>Explore Syndicates</Button>
        <Button variant="outline" render={<Link href="/orders" />}>
          Order book
        </Button>
      </div>
    </main>
  );
}
