"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";

/** Rows shown at first and added by each "Show more", for tables and lists. */
export const PAGE_SIZE = 20;

/**
 * Shows a long list a page at a time. Sorting, filters and search still run on the whole list before this, so
 * a search finds every row; only the display is cut.
 */
export function useShowMore<T>(items: readonly T[], step = PAGE_SIZE) {
  const [count, setCount] = useState(step);
  return {
    visible: items.slice(0, count),
    left: Math.max(0, items.length - count),
    step,
    more: () => setCount((c) => c + step),
  };
}

/** "Show 20 more (34 left)", gone once everything is shown. */
export function ShowMore({ page }: { page: { left: number; step: number; more: () => void } }) {
  if (page.left <= 0) return null;
  return (
    <div className="flex justify-center">
      <Button variant="outline" size="sm" onClick={page.more}>
        Show {Math.min(page.step, page.left)} more
        <span className="text-muted-foreground">({page.left} left)</span>
      </Button>
    </div>
  );
}

/**
 * A list shown a page at a time: renders `children` with the visible rows, then "Show more". The same visible
 * rows can feed a table and its phone cards, so both stay in step.
 */
export function Paged<T>({ items, step = PAGE_SIZE, children }: { items: readonly T[]; step?: number; children: (visible: T[]) => ReactNode }) {
  const page = useShowMore(items, step);
  return (
    <>
      {children(page.visible)}
      <ShowMore page={page} />
    </>
  );
}
