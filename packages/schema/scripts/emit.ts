// Writes every schema as a JSON Schema file under packages/schema/json/.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { jsonSchemas } from "../src/index.ts";

const out = join(import.meta.dir, "..", "json");
await mkdir(out, { recursive: true });
for (const [name, schema] of Object.entries(jsonSchemas)) {
  const body = { $schema: "https://json-schema.org/draft/2020-12/schema", $id: `pf/${name}.json`, ...schema };
  await Bun.write(join(out, `${name}.json`), `${JSON.stringify(body, null, 2)}\n`);
}
console.log(`wrote ${Object.keys(jsonSchemas).length} schemas to ${out}`);
