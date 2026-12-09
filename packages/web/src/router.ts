import { useSyncExternalStore } from "react";
import { formatRoute, parseHash, type Route } from "./model/route.ts";

const subscribe = (fn: () => void): (() => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash);
}

export function useRoute(): Route {
  const hash = useHash();
  return parseHash(hash);
}

/** Replace the query of the current route without adding a history entry, so typing in a filter stays linkable. */
export function replaceQuery(query: Record<string, string>): void {
  const route = parseHash(window.location.hash);
  history.replaceState(null, "", formatRoute({ ...route, query }));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
