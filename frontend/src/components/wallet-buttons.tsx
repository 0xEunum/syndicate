"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { ChevronDownIcon, TriangleAlertIcon, WalletIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The header's network and account buttons, drawn with the app's own Button so they match every other button in
 * both themes. RainbowKit still handles connecting, switching networks and the account menu (its popups).
 * `stacked`: one full-width button per row, for the mobile menu.
 */
export function WalletButtons({ stacked = false }: { stacked?: boolean }) {
  return (
    <ConnectButton.Custom>
      {({ account, chain, mounted, openAccountModal, openChainModal, openConnectModal }) => {
        // Before mount, keep the space so the header doesn't jump.
        if (!mounted) return <div className="h-9 w-36" aria-hidden="true" />;
        if (!account || !chain) {
          return (
            <Button size="sm" className={stacked ? "w-full" : undefined} onClick={openConnectModal}>
              <WalletIcon data-icon="inline-start" />
              Connect wallet
            </Button>
          );
        }
        if (chain.unsupported) {
          return (
            <Button variant="destructive" size="sm" className={stacked ? "w-full" : undefined} onClick={openChainModal}>
              <TriangleAlertIcon data-icon="inline-start" />
              Wrong network
            </Button>
          );
        }
        // Connected: soft magenta (border + tint), the same family as the solid "Connect wallet" button.
        const connected = "border-primary/60 bg-primary/10 dark:border-primary/60 dark:bg-primary/15";
        return (
          <div className={stacked ? "flex flex-col gap-2.5" : "flex items-center gap-2"}>
            <Button
              variant="outline"
              size="sm"
              className={cn(connected, stacked && "w-full justify-between")}
              onClick={openChainModal}
              aria-label={`Network: ${chain.name}. Change network`}
            >
              {chain.name}
              <ChevronDownIcon data-icon="inline-end" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={cn(connected, stacked && "w-full")}
              onClick={openAccountModal}
              aria-label={`Account ${account.displayName}. Open account menu`}
            >
              <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
              {account.displayName}
            </Button>
          </div>
        );
      }}
    </ConnectButton.Custom>
  );
}
