import { useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "light" | "dark";

/** Choices kept in this browser only. `view` is whose work comes first: the reader's own (the default) or nobody's, the team view. */
export interface Prefs {
  theme: ThemeChoice;
  view: "me" | "team";
}

const KEY = "pf.prefs";
const DEFAULTS: Prefs = { theme: "system", view: "me" };

function load(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
    return {
      theme: raw.theme === "light" || raw.theme === "dark" ? raw.theme : "system",
      view: raw.view === "team" ? "team" : "me",
    };
  } catch {
    return DEFAULTS;
  }
}

let prefs: Prefs = typeof localStorage === "undefined" ? DEFAULTS : load();
const listeners = new Set<() => void>();
const dark = typeof matchMedia === "undefined" ? null : matchMedia("(prefers-color-scheme: dark)");

export function resolvedTheme(p: Prefs = prefs): "light" | "dark" {
  if (p.theme !== "system") return p.theme;
  return dark?.matches ? "dark" : "light";
}

/** index.html sets the same attribute before the first paint; this keeps it right afterwards. */
export function applyTheme(): void {
  document.documentElement.dataset.theme = resolvedTheme();
}

dark?.addEventListener("change", () => {
  if (prefs.theme === "system") applyTheme();
});

export function setPrefs(patch: Partial<Prefs>): void {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for this page only.
  }
  applyTheme();
  for (const l of listeners) l();
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, () => prefs);
}
