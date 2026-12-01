"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False on the server and while React hydrates, true right after. Pages that branch on the wallet (connected or
 * not) read the wallet through this: the server always renders "not connected", but wagmi reconnects a returning
 * wallet as soon as the app starts, so without it the hydrating page wouldn't match the server's HTML.
 */
export function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/** The connected address once hydrated (undefined before), for pages that branch on it. */
export function hydratedAddress<T>(hydrated: boolean, address: T | undefined): T | undefined {
  return hydrated ? address : undefined;
}
