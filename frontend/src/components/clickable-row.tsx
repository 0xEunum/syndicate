"use client";

import { useRouter } from "next/navigation";

import { TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * A table row that opens `href` when clicked anywhere (a mouse shortcut). Clicks on links and buttons inside the
 * row do their own thing; keyboard users reach the same page through the row's own link or button.
 */
export function ClickableRow({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <TableRow
      className={cn("cursor-pointer active:bg-primary/20", className)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a, button, input, [role=button]")) return;
        router.push(href);
      }}
    >
      {children}
    </TableRow>
  );
}
