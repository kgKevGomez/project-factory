import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearEmbeddedSite, contentType, lookupSite, requireSite, setEmbeddedSite } from "./site.ts";

const roots: string[] = [];
afterEach(async () => {
  for (const r of roots.splice(0)) await rm(r, { recursive: true, force: true });
});

async function dist(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "pf-site-"));
  roots.push(root);
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "index.html"), "<h1>disk</h1>");
  await writeFile(join(root, "assets", "app.js"), "export {};");
  return root;
}

test("reads files from the built directory, with / as index.html and the right content types", async () => {
  const root = await dist();
  const index = await lookupSite("/", root);
  expect(index?.type).toBe("text/html; charset=utf-8");
  expect(await new Response(index?.body).text()).toBe("<h1>disk</h1>");
  expect((await lookupSite("/assets/app.js", root))?.type).toBe("text/javascript; charset=utf-8");
  expect(await lookupSite("/missing.css", root)).toBeNull();
  expect(await lookupSite("/../secret", root)).toBeNull();
  expect(await lookupSite("/%2e%2e/secret", root)).toBeNull();
});

test("a missing build says to run build:web", async () => {
  const empty = await mkdtemp(join(tmpdir(), "pf-site-"));
  roots.push(empty);
  await expect(requireSite(empty)).rejects.toThrow("bun run build:web");
  await expect(lookupSite("/", empty)).rejects.toThrow("bun run build:web");
});

test("embedded files win over the disk and are decoded from base64", async () => {
  const root = await dist();
  setEmbeddedSite({
    "/index.html": { type: "text/html; charset=utf-8", base64: Buffer.from("<h1>embedded</h1>").toString("base64") },
    "/assets/logo.svg": { type: "image/svg+xml", base64: Buffer.from("<svg/>").toString("base64") },
  });
  try {
    const index = await lookupSite("/", root);
    expect(await new Response(index?.body).text()).toBe("<h1>embedded</h1>");
    expect((await lookupSite("/assets/logo.svg", root))?.type).toBe("image/svg+xml");
    expect(await lookupSite("/assets/app.js", root)).toBeNull();
    await requireSite(join(root, "nowhere"));
  } finally {
    clearEmbeddedSite();
  }
});

test("unknown extensions are served as binary", () => {
  expect(contentType("a.wasm")).toBe("application/octet-stream");
});
