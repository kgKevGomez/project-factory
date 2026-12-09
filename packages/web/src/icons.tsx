import type { ReactNode } from "react";

/** 16px line icons drawn on a 16x16 grid, coloured by the text colour. */
const PATHS = {
  overview: <path d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z" />,
  board: <path d="M2.5 2.5h3v9h-3zM6.5 2.5h3v11h-3zM10.5 2.5h3v6h-3z" />,
  backlog: <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.5M2.5 8h.5M2.5 12h.5" />,
  graph: (
    <>
      <circle cx="3.5" cy="8" r="1.75" />
      <circle cx="12.5" cy="3.75" r="1.75" />
      <circle cx="12.5" cy="12.25" r="1.75" />
      <path d="M5.1 7.25 10.9 4.5M5.1 8.75l5.8 2.75" />
    </>
  ),
  metrics: <path d="M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.5 11V6" />,
  discovery: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M10.4 5.6 9.1 9.1 5.6 10.4l1.3-3.5z" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3.25 3.25" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M3.6 12.4l1.05-1.05M11.35 4.65l1.05-1.05" />
    </>
  ),
  moon: <path d="M13.25 9.6A5.75 5.75 0 1 1 6.4 2.75a4.6 4.6 0 0 0 6.85 6.85z" />,
  system: <path d="M2.5 3h11v7.5h-11zM6 13.25h4M8 10.5v2.75" />,
  copy: <path d="M5.5 5.5h7.75v7.75H5.5zM10.5 5.5V2.75H2.75v7.75H5.5" />,
  check: <path d="m3 8.5 3.25 3.25L13 4.5" />,
  close: <path d="m3.75 3.75 8.5 8.5M12.25 3.75l-8.5 8.5" />,
  chevronRight: <path d="m6 3.5 4.5 4.5L6 12.5" />,
  chevronDown: <path d="m3.5 6 4.5 4.5L12.5 6" />,
  external: <path d="M9 2.75h4.25V7M13.25 2.75 7.5 8.5M11 9.5v3.75H2.75V5H6.5" />,
  expand: <path d="M9.5 2.75h3.75V6.5M13.25 2.75 9 7M6.5 13.25H2.75V9.5M2.75 13.25 7 9" />,
  warning: <path d="M8 2.25 14.25 13H1.75zM8 6.5v3M8 11.25v.25" />,
  clock: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 4.75V8l2.25 1.5" />
    </>
  ),
  user: (
    <>
      <circle cx="8" cy="5.5" r="2.75" />
      <path d="M2.75 13.5a5.25 5.25 0 0 1 10.5 0" />
    </>
  ),
  filter: <path d="M2.5 3.5h11L9.5 8.25v4.25l-3-1.25v-3z" />,
  arrowRight: <path d="M2.75 8h10.5M9.5 4.25 13.25 8 9.5 11.75" />,
  sortUp: <path d="M8 12.5v-9M4.5 7 8 3.5 11.5 7" />,
  sortDown: <path d="M8 3.5v9M4.5 9 8 12.5 11.5 9" />,
  pr: (
    <>
      <circle cx="4" cy="3.75" r="1.5" />
      <circle cx="4" cy="12.25" r="1.5" />
      <circle cx="12" cy="12.25" r="1.5" />
      <path d="M4 5.25v5.5M12 10.75V7a2 2 0 0 0-2-2H8M9.5 3.25 7.75 5 9.5 6.75" />
    </>
  ),
  question: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M6.25 6.5a1.75 1.75 0 1 1 2.6 1.5c-.5.3-.85.7-.85 1.25M8 11.25v.25" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, title, className }: { name: IconName; size?: number; title?: string; className?: string }) {
  return (
    <svg
      className={`icon${className ? ` ${className}` : ""}`}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      {PATHS[name]}
    </svg>
  );
}
