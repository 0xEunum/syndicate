"use client";

import { motion, useInView, useReducedMotion } from "motion/react";
import { useRef } from "react";

import { cn } from "@/lib/utils";

type SkinRingProps = {
  /** Manager's share of the position, 0–100. */
  managerPct: number;
  /** The manager's minimum (floor), 0–100. Drawn as a tick. */
  floorPct: number;
  /** Diameter in px. */
  size?: number;
  /** Ring thickness in viewBox units (the viewBox is 120). */
  thickness?: number;
  /** Big text in the middle, e.g. "42%". Omit for small rings. */
  label?: string;
  /** Small text under the label, e.g. "manager". */
  sublabel?: string;
  className?: string;
};

// The one signature motion in the app: the manager's arc draws, the followers' arc follows, the floor tick lands.
const DRAW = { duration: 0.9, ease: [0.22, 1, 0.36, 1] } as const;

/**
 * The Syndicate skin ring: magenta is the manager's money, pink the followers', and the tick marks the floor
 * the manager can never go below. It draws itself the first time it scrolls into view, and animates smoothly
 * when the numbers change. With reduced motion, it simply appears.
 */
export function SkinRing({ managerPct, floorPct, size = 44, thickness = 16, label, sublabel, className }: SkinRingProps) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-40px" });
  const reduceMotion = useReducedMotion();
  const drawn = inView || Boolean(reduceMotion);

  const pct = Math.min(100, Math.max(0, managerPct)) / 100;
  const r = 50 - thickness / 2;
  // A small gap either side of the manager's arc, as a fraction of the circle.
  const gap = pct > 0 && pct < 1 ? 1.6 / (2 * Math.PI * r) : 0;
  const followers = Math.max(0, 1 - pct - gap * 2);
  const angle = (Math.min(100, Math.max(0, floorPct)) / 100) * 2 * Math.PI;
  const inner = r - thickness / 2 - 2;
  const outer = r + thickness / 2 + 2;
  const fontSize = Math.max(13, size / 4);
  const instant = { duration: 0 };

  return (
    <div
      ref={ref}
      role="img"
      aria-label={`Manager holds ${Math.round(pct * 100)}%, followers ${Math.round(100 - pct * 100)}%, floor ${Math.round(floorPct)}%`}
      className={cn("relative shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 120 120" className="block size-full -rotate-90" aria-hidden="true">
        <circle cx="60" cy="60" r={r} fill="none" strokeWidth={thickness} className="stroke-track" />
        <motion.circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          strokeWidth={thickness}
          className="stroke-follower"
          initial={{ pathLength: 0, pathOffset: pct + gap }}
          animate={drawn ? { pathLength: followers, pathOffset: pct + gap } : { pathLength: 0, pathOffset: pct + gap }}
          transition={reduceMotion ? instant : { ...DRAW, delay: 0.15 }}
        />
        <motion.circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          strokeWidth={thickness}
          className="stroke-manager"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: drawn ? pct : 0 }}
          transition={reduceMotion ? instant : DRAW}
        />
        <motion.line
          x1={60 + inner * Math.cos(angle)}
          y1={60 + inner * Math.sin(angle)}
          x2={60 + outer * Math.cos(angle)}
          y2={60 + outer * Math.sin(angle)}
          strokeWidth="3"
          strokeLinecap="round"
          className="stroke-foreground"
          initial={{ opacity: 0 }}
          animate={{ opacity: drawn ? 1 : 0 }}
          transition={reduceMotion ? instant : { duration: 0.3, delay: 0.75 }}
        />
      </svg>
      {label && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
          <span className="font-heading font-medium" style={{ fontSize }}>
            {label}
          </span>
          {sublabel && size >= 96 && (
            <span className="text-muted-foreground" style={{ fontSize: Math.min(16, Math.max(11, fontSize / 3 + 3)) }}>
              {sublabel}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** Legend for the ring colors, shown next to lists of rings. */
export function SkinRingLegend({ className }: { className?: string }) {
  return (
    <span className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground", className)}>
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] bg-manager" aria-hidden="true" />
        manager
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[3px] bg-follower" aria-hidden="true" />
        followers
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-[3px] rounded-[1px] bg-foreground" aria-hidden="true" />
        floor
      </span>
    </span>
  );
}
