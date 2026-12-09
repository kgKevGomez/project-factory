import { useCallback, useSyncExternalStore } from "react";
import { formatRoute, parseHash, storyHref, type Route } from "./model/route.ts";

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

/** Go to `href` (a `#/...` address), adding a history entry. */
export function navigate(href: string): void {
  window.location.hash = href;
}

/**
 * Change query values of the current route without adding a history entry, so typing in a filter stays linkable.
 * An empty string or `null` removes the key; keys not named are kept (the story side panel lives in the query too).
 */
export function setQuery(patch: Record<string, string | null>): void {
  const route = parseHash(window.location.hash);
  const query = { ...route.query };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === "") delete query[k];
    else query[k] = v;
  }
  history.replaceState(null, "", formatRoute({ ...route, query }));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Builds story links for the current route: the side panel over a view, or the page when already on the story page. */
export function useStoryHref(): (id: string, task?: string | null) => string {
  const hash = useHash();
  return useCallback((id: string, task?: string | null) => storyHref(parseHash(hash), id, task), [hash]);
}
