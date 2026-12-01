"use client";

import { ArrowRightIcon, MenuIcon, MoonIcon, SunIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useId, useState } from "react";

import { FaucetDialog } from "@/components/faucet-dialog";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { WalletButtons } from "@/components/wallet-buttons";
import { cn } from "@/lib/utils";
import { LITEPAPER_URL } from "@/config/links";

export const NAV = [
  { href: "/app", label: "Syndicates" },
  { href: "/orders", label: "Orders" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/desk", label: "Desk" },
  { href: "/swap", label: "Swap" },
] as const;

/**
 * The Syndicate mark: the skin ring (manager arc, followers arc, the floor tick) around a disc split by an S.
 * Same geometry as src/app/icon.svg and public/brand/.
 */
export function Logo({ size = 30 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <clipPath id={id}>
        <circle cx="32" cy="32" r="12.5" />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <path d="M32 19.5C25.5 19.5 25.5 32 32 32C38.5 32 38.5 44.5 32 44.5H19.5V19.5Z" className="fill-manager" />
        <path d="M32 19.5C25.5 19.5 25.5 32 32 32C38.5 32 38.5 44.5 32 44.5H44.5V19.5Z" className="fill-follower" />
      </g>
      <circle cx="32" cy="32" r="22.5" fill="none" strokeWidth="12" strokeDasharray="59.38 141.37" transform="rotate(-90 32 32)" className="stroke-manager" />
      <circle cx="32" cy="32" r="22.5" fill="none" strokeWidth="12" strokeDasharray="74.93 141.37" strokeDashoffset="-62.91" transform="rotate(-90 32 32)" className="stroke-follower" />
      <line x1="48.64" y1="37.41" x2="60.53" y2="41.27" strokeWidth="3" strokeLinecap="round" className="stroke-foreground" />
    </svg>
  );
}

function isActive(pathname: string, href: string) {
  if (href === "/app") return pathname === "/app" || pathname.startsWith("/syndicate") || pathname.startsWith("/manager");
  return pathname === href || pathname.startsWith(`${href}/`);
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const next = resolvedTheme === "dark" ? "light" : "dark";
  return (
    <Button variant="outline" size="icon-sm" aria-label="Toggle light and dark theme" onClick={() => setTheme(next)}>
      <SunIcon className="hidden dark:block" />
      <MoonIcon className="dark:hidden" />
    </Button>
  );
}

/** Same height as the header, shown for the instant before it renders. */
export function SiteHeaderPlaceholder() {
  return <div className="h-[73px] border-b bg-background" aria-hidden="true" />;
}

/** Phones and tablets: everything in the header moves into a side menu. */
function MobileMenu({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="outline" size="icon-sm" aria-label="Open menu" />}>
        <MenuIcon />
      </SheetTrigger>
      <SheetContent side="right" className="flex w-[86vw] max-w-sm flex-col gap-6 p-6">
        <SheetHeader className="p-0">
          <SheetTitle className="flex items-center gap-2.5 font-heading text-xl">
            <Logo />
            Syndicate
          </SheetTitle>
        </SheetHeader>
        <nav aria-label="Main" className="flex flex-col">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={cn(
                  "flex items-center justify-between rounded-xl border-l-2 border-transparent px-3 py-3 text-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-primary active:text-primary-foreground",
                  active && "border-primary bg-accent/60 font-medium text-foreground",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="flex flex-col gap-3 border-t pt-6">
          <WalletButtons stacked />
          <div className="flex items-center gap-2.5">
            <FaucetDialog />
            <ThemeToggle />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Sections of the landing page, linked from its header. */
const LANDING_SECTIONS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#two-sides", label: "For LPs and managers" },
  { href: "#why-a-hook", label: "Why a hook" },
] as const;

/** The landing page's header: its sections, the docs, and the way into the app. */
function LandingHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center gap-x-8 px-4 py-3.5 max-sm:gap-x-3 sm:px-10">
        <Link href="/" className="flex shrink-0 items-center gap-2.5 font-heading text-[23px] font-semibold max-sm:gap-2 max-sm:text-[20px]">
          <Logo />
          Syndicate
        </Link>
        <nav aria-label="Sections" className="hidden flex-1 justify-center gap-8 lg:flex">
          {LANDING_SECTIONS.map((s) => (
            <a key={s.href} href={s.href} className="text-muted-foreground transition-colors hover:text-highlight">
              {s.label}
            </a>
          ))}
          <a
            href="https://github.com/0xEunum/syndicate#readme"
            target="_blank"
            rel="noreferrer"
            className="text-muted-foreground transition-colors hover:text-highlight"
          >
            Docs
          </a>
          <a href={LITEPAPER_URL} target="_blank" rel="noreferrer" className="text-muted-foreground transition-colors hover:text-highlight">
            Litepaper
          </a>
        </nav>
        <div className="ml-auto flex items-center gap-2.5 max-sm:gap-1.5 lg:ml-0">
          {/* The smallest phones (under 360px) don't fit it next to "Launch app"; the system theme applies. */}
          <span className="max-[359px]:hidden">
            <ThemeToggle />
          </span>
          <Button render={<Link href="/app" />} className="max-sm:px-3.5">
            Launch app
            <ArrowRightIcon data-icon="inline-end" className="max-sm:hidden" />
          </Button>
        </div>
      </div>
    </header>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  if (pathname === "/") return <LandingHeader />;

  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center gap-x-8 px-4 py-4 sm:px-10">
        <Link href="/" className="flex items-center gap-2.5 font-heading text-[23px] font-semibold">
          <Logo />
          Syndicate
        </Link>

        {/* Wide screens: everything in one row. */}
        <nav aria-label="Main" className="hidden flex-1 gap-6 lg:flex">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "border-b-2 border-transparent py-1.5 text-muted-foreground transition-colors hover:border-follower hover:text-highlight",
                  active && "border-primary font-medium text-foreground",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="hidden items-center gap-2.5 lg:flex">
          <FaucetDialog />
          <ThemeToggle />
          <WalletButtons />
        </div>

        {/* Phones and tablets: the menu button. */}
        <div className="ml-auto lg:hidden">
          <MobileMenu pathname={pathname} />
        </div>
      </div>
    </header>
  );
}
