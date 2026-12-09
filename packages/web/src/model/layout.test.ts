import { expect, test } from "bun:test";
import { buildSample } from "../sample/index.ts";
import { buildGraph, groupStories } from "./graph.ts";
import { fitView, layoutGraph, packBoxes, route, type Box, type FrameSpec } from "./layout.ts";

const { project } = buildSample(new Date("2026-12-09T12:00:00Z"));
const model = buildGraph(project, { showCancelled: false });
const specs = (mode: "feature" | "state"): FrameSpec[] =>
  groupStories(model, project, mode).map((g) => ({ id: g.id, stories: g.stories, headH: 48, minW: 0 }));
const apart = (a: Box, b: Box) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

test("packBoxes ranks dependencies left to right and puts the unlinked in a grid below", () => {
  const items = ["a", "b", "c", "d", "e"].map((id) => ({ id, w: 100, h: 40 }));
  const p = packBoxes(items, [{ from: "a", to: "b" }, { from: "b", to: "c" }], 8, 20, 2);
  const at = (id: string): Box => {
    const b = p.boxes.get(id);
    if (!b) throw new Error(`no box ${id}`);
    return b;
  };
  const [a, b, c, d, e] = [at("a"), at("b"), at("c"), at("d"), at("e")] as [Box, Box, Box, Box, Box];
  expect(a.x + a.w).toBeLessThan(b.x);
  expect(b.x + b.w).toBeLessThan(c.x);
  expect(d.y).toBeGreaterThanOrEqual(Math.max(a.y + a.h, b.y + b.h, c.y + c.h));
  expect(e.y).toBe(d.y);
  expect(p.width).toBeGreaterThanOrEqual(c.x + c.w);
});

for (const mode of ["feature", "state"] as const) {
  test(`every story is laid out inside its frame and nothing overlaps (${mode})`, () => {
    const open = new Set(model.stories.filter((s) => s.tasks.length > 0).map((s) => s.id));
    const frames = specs(mode);
    const l = layoutGraph(model, frames, open, () => ({ lines: 2, who: false }), { w: 1000, h: 700 }, mode === "feature" ? "columns" : "lanes");
    expect(l.frames.length).toBe(frames.length);
    expect(l.stories.size).toBe(model.stories.length);
    for (const f of frames) {
      const frame = l.frames.find((x) => x.id === f.id)?.box as Box;
      for (const id of f.stories) {
        const b = (l.stories.get(id) as { box: Box }).box;
        expect(b.x).toBeGreaterThanOrEqual(frame.x);
        expect(b.y).toBeGreaterThanOrEqual(frame.y + 48);
        expect(b.x + b.w).toBeLessThanOrEqual(frame.x + frame.w + 0.01);
        expect(b.y + b.h).toBeLessThanOrEqual(frame.y + frame.h + 0.01);
      }
    }
    const boxes = [...l.stories.values()].map((s) => s.box);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(apart(boxes[i] as Box, boxes[j] as Box)).toBe(true);
    const fr = l.frames.map((f) => f.box);
    for (let i = 0; i < fr.length; i++) for (let j = i + 1; j < fr.length; j++) expect(apart(fr[i] as Box, fr[j] as Box)).toBe(true);
    expect(l.edges.length).toBe(model.storyEdges.length);
  });
}

test("an expanded story grows to hold its tasks, inside its box", () => {
  const frames = specs("feature");
  const closed = layoutGraph(model, frames, new Set(), () => ({ lines: 2, who: false }), { w: 1000, h: 700 }, "lanes");
  const open = layoutGraph(model, frames, new Set(["s-5e05"]), () => ({ lines: 2, who: false }), { w: 1000, h: 700 }, "lanes");
  const sl = open.stories.get("s-5e05");
  if (!sl?.tasks) throw new Error("not expanded");
  expect(sl.box.h).toBeGreaterThan(closed.stories.get("s-5e05")?.box.h ?? 0);
  expect(closed.stories.get("s-5e05")?.tasks).toBeNull();
  for (const t of sl.tasks.boxes.values()) {
    expect(t.x + t.w).toBeLessThanOrEqual(sl.box.w);
    expect(t.y + t.h).toBeLessThanOrEqual(sl.box.h);
  }
});

test("story dependencies run left to right inside a frame", () => {
  const l = layoutGraph(model, specs("feature"), new Set(), () => ({ lines: 2, who: false }), { w: 3000, h: 700 }, "columns");
  const a = l.stories.get("s-5e05")?.box as Box;
  const b = l.stories.get("s-4d04")?.box as Box;
  expect(a.x + a.w).toBeLessThan(b.x);
});

test("fitView centres, never scales above 1, keeps the minimum unless the width needs less", () => {
  expect(fitView(400, 200, { w: 1000, h: 600 }, 0.9, 24)).toEqual({ k: 1, x: 300, y: 200 });
  const tall = fitView(500, 2000, { w: 1000, h: 600 }, 0.6, 24);
  expect(tall.k).toBe(0.6);
  expect(tall.x).toBe(350);
  expect(tall.y).toBe(24);
  const wide = fitView(2000, 300, { w: 1000, h: 600 }, 0.9, 24);
  expect(wide.k).toBeCloseTo(0.476, 3);
  expect(wide.x).toBe(24);
  expect(fitView(1000, 600, { w: 1000, h: 600 }, 0.5, 24).k).toBeCloseTo(0.92, 2);
});

test("by Feature the frames run in columns by dependency, fillers under the shortest column", () => {
  const frames = specs("feature");
  const l = layoutGraph(model, frames, new Set(), () => ({ lines: 2, who: false }), { w: 1200, h: 800 }, "columns");
  const frameOf = (story: string) => frames.find((f) => f.stories.includes(story))?.id as string;
  const box = (id: string) => l.frames.find((f) => f.id === id)?.box as Box;
  for (const e of model.storyEdges) {
    const a = frameOf(e.from);
    const b = frameOf(e.to);
    if (a !== b) expect(box(a).x + box(a).w).toBeLessThan(box(b).x);
  }
  const tops = new Map<number, number>();
  for (const f of l.frames) tops.set(f.box.x, Math.min(tops.get(f.box.x) ?? Infinity, f.box.y));
  expect([...tops.values()].every((y) => y === 0)).toBe(true);
});

test("tasks with no dependencies fill free cells next to the chain", () => {
  const items = ["a", "b", "c", "d", "e"].map((id) => ({ id, w: 100, h: 40 }));
  const p = packBoxes(items, [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "a", to: "d" }], 8, 20, 2);
  const e = p.boxes.get("e") as Box;
  expect(p.height).toBeLessThanOrEqual(3 * 40 + 2 * 8);
  expect(e.x).toBe(0);
});

test("an edge goes around a story that is in its way", () => {
  const a: Box = { x: 0, y: 0, w: 100, h: 60 };
  const b: Box = { x: 500, y: 0, w: 100, h: 60 };
  const wall: Box = { x: 250, y: -20, w: 100, h: 100 };
  const straight = route(a, b, () => 28, []);
  const around = route(a, b, () => 28, [a, b, wall]);
  expect(around).not.toBe(straight);
  expect(around).toContain("Q");
});

test("by state the lanes start at the same left edge, span the same width and run top to bottom", () => {
  const frames = specs("state");
  const l = layoutGraph(model, frames, new Set(), () => ({ lines: 1, who: false }), { w: 1000, h: 700 }, "lanes");
  expect(l.frames.length).toBeGreaterThan(2);
  for (const f of l.frames) {
    expect(f.box.x).toBe(0);
    expect(f.box.w).toBe(l.frames[0]?.box.w as number);
  }
  for (let i = 1; i < l.frames.length; i++) {
    const prev = l.frames[i - 1]?.box as Box;
    expect(l.frames[i]?.box.y as number).toBeGreaterThanOrEqual(prev.y + prev.h);
  }
});

test("a lane wraps its stories when it is narrower than all of them side by side", () => {
  const items = ["a", "b", "c", "d"].map((id) => ({ id, w: 200, h: 40 }));
  const p = packBoxes(items, [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "d" }], 8, 20, 2, false, 450);
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => p.boxes.get(id) as Box);
  expect(a?.y).toBe(b?.y);
  expect(c?.y as number).toBeGreaterThan((a?.y as number) + 40);
  expect(c?.x).toBe(0);
  expect(d?.x as number).toBeGreaterThan(0);
  expect(p.width).toBeLessThanOrEqual(450);
});

test("by Feature the frame called none is last: below every other frame, flush left", () => {
  const frames: FrameSpec[] = [...specs("feature").filter((f) => f.id !== "none"), { id: "none", stories: ["s-d001"], headH: 48, minW: 0 }];
  const l = layoutGraph(model, frames, new Set(), () => ({ lines: 1, who: false }), { w: 1400, h: 900 }, "columns");
  const none = l.frames.find((f) => f.id === "none")?.box as Box;
  const left = Math.min(...l.frames.map((f) => f.box.x));
  expect(none.x).toBe(left);
  for (const f of l.frames) if (f.id !== "none") expect(f.box.y + f.box.h).toBeLessThanOrEqual(none.y);
});
