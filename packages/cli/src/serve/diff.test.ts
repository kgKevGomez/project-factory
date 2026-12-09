import { expect, test } from "bun:test";
import { changedFiles } from "./diff.ts";

const project = (generatedAt: string, extra = {}) => JSON.stringify({ generated_at: generatedAt, stories: [], ...extra });

test("a rebuild that only moves generated_at changes nothing", () => {
  const before = { "project.json": project("2026-12-09T10:00:00Z"), "discovery.json": "{}" };
  const after = { "project.json": project("2026-12-09T10:00:15Z"), "discovery.json": "{}" };
  expect(changedFiles(before, after)).toEqual([]);
});

test("names exactly the files whose content changed", () => {
  const before = { "project.json": project("2026-12-09T10:00:00Z"), "stories/s-1a01.json": '{"a":1}', "discovery.json": "{}" };
  const after = {
    "project.json": project("2026-12-09T10:00:15Z", { assignments: [1] }),
    "stories/s-1a01.json": '{"a":1}',
    "discovery.json": "{}",
  };
  expect(changedFiles(before, after)).toEqual(["project.json"]);
});

test("whitespace is not a change, added and removed files are", () => {
  const before = { "stories/s-1a01.json": '{"a":1,"b":2}', "stories/s-2b02.json": "{}" };
  const after = { "stories/s-1a01.json": '{ "a": 1, "b": 2 }', "stories/s-3c03.json": "{}" };
  expect(changedFiles(before, after)).toEqual(["stories/s-2b02.json", "stories/s-3c03.json"]);
});
