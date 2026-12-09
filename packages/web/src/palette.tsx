import { useEffect, useMemo, useRef, useState } from "react";
import { store, useData } from "./data.ts";
import { Icon } from "./icons.tsx";
import { paletteItems, searchItems, type PaletteItem } from "./model/palette.ts";
import { navigate, useRoute } from "./router.ts";

/** Jump to a view, story, task, driver or discovery record by typing. Opened with Cmd+K, Ctrl+K or `/`. */
export function Palette({ onClose }: { onClose: () => void }) {
  const { project, discovery } = useData();
  const route = useRoute();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => store.requestDiscovery(), []);

  const all = useMemo(() => (project ? paletteItems(project, discovery, route) : []), [project, discovery, route]);
  const found = useMemo(() => searchItems(all, query), [all, query]);
  const current = Math.min(active, Math.max(0, found.length - 1));

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const go = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    navigate(item.href);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive(found.length === 0 ? 0 : (current + 1) % found.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(found.length === 0 ? 0 : (current - 1 + found.length) % found.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(found[current]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div className="palette-layer" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Search or jump to" data-testid="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="palette-input">
          <Icon name="search" />
          <input
            autoFocus
            type="text"
            value={query}
            placeholder="Search stories, tasks, drivers and discovery records"
            aria-label="Search or jump to"
            aria-controls="palette-list"
            data-testid="palette-input"
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
          <span className="kbd">esc</span>
        </div>
        <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {found.length === 0 ? <li className="palette-empty">Nothing matches "{query.trim()}".</li> : null}
          {found.map((item, i) => (
            <li key={item.key} role="presentation">
              {i === 0 || found[i - 1]?.group !== item.group ? <div className="palette-group label">{item.group}</div> : null}
              <button
                type="button"
                role="option"
                aria-selected={i === current}
                className="palette-item"
                data-testid={`palette-item-${item.key}`}
                onMouseMove={() => setActive(i)}
                onClick={() => go(item)}
              >
                {item.id ? <span className="id">{item.id}</span> : null}
                <span className="truncate">{item.label}</span>
                {item.hint ? <span className="palette-hint truncate">{item.hint}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        <div className="palette-foot">
          <span>
            <span className="kbd">↑</span> <span className="kbd">↓</span> to move
          </span>
          <span>
            <span className="kbd">↵</span> to open
          </span>
        </div>
      </div>
    </div>
  );
}
