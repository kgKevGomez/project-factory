import { describe, expect, test } from "bun:test";
import type { ActivityEntry } from "@pf/schema";
import { groupActivity, lineText, parseSubject } from "./activity.ts";

const at = (day: number, hour: number, min = 0): string => new Date(2026, 11, day, hour, min).toISOString();
const entry = (day: number, hour: number, author: string, subject: string, min = 0): ActivityEntry => ({ at: at(day, hour, min), author, subject, commit: `c${day}${hour}${min}${subject.length}` });
const now = new Date(2026, 11, 9, 15).getTime();

describe("parseSubject", () => {
  test("story, task and planning subjects", () => {
    expect(parseSubject("pf(s-2b02/t1): file sessions")).toEqual({ ref: { story: "s-2b02", task: "t1" }, rest: "file sessions" });
    expect(parseSubject("pf(s-2b02): create story")).toEqual({ ref: { story: "s-2b02", task: null }, rest: "create story" });
    expect(parseSubject("pf(s-2b02/_plan): plan").ref).toEqual({ story: "s-2b02", task: null });
  });
  test("free text", () => {
    expect(parseSubject("Initial commit")).toEqual({ ref: null, rest: "Initial commit" });
  });
});

describe("groupActivity", () => {
  test("groups by day, newest first, with day labels", () => {
    const days = groupActivity([entry(7, 9, "a", "x"), entry(9, 9, "a", "y"), entry(8, 9, "a", "z")], now);
    expect(days.map((d) => d.label)).toEqual(["Today", "Yesterday", "7 Dec 2026"]);
    expect(days[0]?.lines[0]?.text).toBe("y");
  });

  test("merges consecutive same-kind commits of one author into one line", () => {
    const entries = ["s-1a01", "s-2b02", "s-3c03"].map((id, i) => entry(9, 10, "kevin", `pf(${id}): create story`, i));
    const [day] = groupActivity(entries, now);
    expect(day?.lines).toHaveLength(1);
    const line = day?.lines[0];
    expect(line?.count).toBe(3);
    expect(lineText(line!)).toBe("3 stories created");
    expect(line?.refs.map((r) => r.story)).toEqual(["s-3c03", "s-2b02", "s-1a01"]);
  });

  test("does not merge across authors, kinds, interleaving entries or days", () => {
    const [today, yesterday] = groupActivity(
      [
        entry(9, 12, "kevin", "pf(s-1a01): create story"),
        entry(9, 11, "ana", "pf(s-2b02): create story"),
        entry(9, 10, "kevin", "pf(s-3c03): create story"),
        entry(9, 9, "kevin", "pf(s-3c03/t1): file sessions"),
        entry(8, 23, "kevin", "pf(s-4d04): create story"),
      ],
      now,
    );
    expect(today?.lines.map((l) => l.count)).toEqual([1, 1, 1, 1]);
    expect(yesterday?.lines).toHaveLength(1);
  });

  test("free text commits are never merged", () => {
    const [day] = groupActivity([entry(9, 10, "a", "tidy"), entry(9, 9, "a", "tidy")], now);
    expect(day?.lines).toHaveLength(2);
    expect(lineText(day!.lines[0]!)).toBe("tidy");
  });

  test("a repeated task or story is listed once", () => {
    const [day] = groupActivity([entry(9, 10, "a", "pf(s-1a01/t1): file sessions"), entry(9, 9, "a", "pf(s-1a01/t1): file sessions")], now);
    expect(day?.lines[0]?.refs).toHaveLength(1);
    expect(lineText(day!.lines[0]!)).toBe("file sessions (2 commits)");
  });
});
