"use client";

import { SkinRing } from "@/components/skin-ring";
import type { MarketState } from "@/hooks/use-market";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

type Ready = Extract<MarketState, { status: "ready" }>;

function RingItem({ tone, label, value, note }: { tone: string; label: string; value: string; note: string }) {
  return (
    <div className="flex gap-3">
      <span className={cn("mt-1.5 size-3 shrink-0 rounded-sm", tone)} aria-hidden />
      <div className="flex flex-col">
        <span className="font-heading text-[26px] leading-tight font-medium">{value}</span>
        <span className="text-sm">{label}</span>
        <span className="text-[13px] text-muted-foreground">{note}</span>
      </div>
    </div>
  );
}

/** The whole market as one skin ring: managers' own money vs followers' money across every open Syndicate. */
/** Live: it moves whenever a manager or follower adds or takes money out. */
export function MarketRing({ market }: { market: Ready }) {
  const open = market.syndicates.filter((r) => r.open);
  const total = market.totals.capitalUsd;
  const managers = market.totals.managersUsd;
  const followers = Math.max(0, total - managers);
  const managerPct = total > 0 ? (managers / total) * 100 : 100;
  // The floors, weighted by size: the least the managers have promised to keep in, overall.
  const floorPct = total > 0 ? open.reduce((s, r) => s + r.floorPct * r.sizeUsd, 0) / total : 0;


  return (
    <div className="flex flex-wrap items-center justify-center gap-8">
      <SkinRing managerPct={managerPct} floorPct={floorPct} size={220} thickness={14} label={`${Math.round(managerPct)}%`} sublabel="managers" />
      <div className="flex flex-col gap-5">
        <RingItem tone="bg-manager" label="Managers' own money" value={formatUsd(managers, { compactAbove: 1e6 })} note={`across ${open.length} open Syndicate${open.length === 1 ? "" : "s"}`} />
        <RingItem tone="bg-follower" label="Followers' money" value={formatUsd(followers, { compactAbove: 1e6 })} note="next to it, in the same positions" />
        <RingItem tone="bg-foreground" label="Floor, on average" value={`${Math.round(floorPct)}%`} note="the least managers can ever hold" />
      </div>
    </div>
  );
}
