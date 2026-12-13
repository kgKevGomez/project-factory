// Builds what a release publishes, into dist/: the binary for each platform (dist/pf-<os>-<arch>) and the npm
// packages (dist/npm/pf-<os>-<arch>, one binary each, and dist/npm/pf, the `pf` command that runs the right one).
// Needs packages/web/dist (run `bun run build:web`).
import { chmod, copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { NPM_PACKAGE, VERSION } from "../packages/core/src/toolkit.ts";

const PLATFORMS = [
  { os: "darwin", cpu: "arm64" },
  { os: "darwin", cpu: "x64" },
  { os: "linux", cpu: "arm64" },
  { os: "linux", cpu: "x64" },
] as const;

const root = resolve(import.meta.dir, "..");
const dist = join(root, "dist");

async function run(cmd: string[]): Promise<void> {
  const code = await Bun.spawn(cmd, { cwd: root, stdout: "inherit", stderr: "inherit" }).exited;
  if (code !== 0) throw new Error(`${cmd.join(" ")} exited with ${code}`);
}

await run(["bun", "run", "scripts/build-bin.ts", ...PLATFORMS.map((p) => `bun-${p.os}-${p.cpu}`)]);
// Bun signs what it builds for macOS only when it builds on macOS; sign every darwin binary the same way.
if (process.platform === "darwin") {
  await run(["codesign", "--force", "--sign", "-", ...PLATFORMS.filter((p) => p.os === "darwin").map((p) => join(dist, `pf-${p.os}-${p.cpu}`))]);
}

const common = {
  version: VERSION,
  license: "UNLICENSED",
  repository: { type: "git", url: "git+https://github.com/kgKevGomez/project-factory.git" },
  homepage: "https://github.com/kgKevGomez/project-factory#readme",
};
const npmDir = join(dist, "npm");
await rm(npmDir, { recursive: true, force: true });

for (const { os, cpu } of PLATFORMS) {
  const dir = join(npmDir, `pf-${os}-${cpu}`);
  await mkdir(join(dir, "bin"), { recursive: true });
  await copyFile(join(dist, `pf-${os}-${cpu}`), join(dir, "bin", "pf"));
  await chmod(join(dir, "bin", "pf"), 0o755);
  const name = `${NPM_PACKAGE}-${os}-${cpu}`;
  await writeFile(
    join(dir, "package.json"),
    `${JSON.stringify({ name, description: `The pf binary for ${os} ${cpu}. Install ${NPM_PACKAGE} instead.`, ...common, os: [os], cpu: [cpu], preferUnplugged: true }, null, 2)}\n`,
  );
  await writeFile(join(dir, "README.md"), `# ${name}\n\nThe \`pf\` binary for ${os} ${cpu}, installed by [${NPM_PACKAGE}](https://www.npmjs.com/package/${NPM_PACKAGE}).\n`);
}

const main = join(npmDir, "pf");
await mkdir(join(main, "bin"), { recursive: true });
await copyFile(join(root, "npm", "pf.js"), join(main, "bin", "pf.js"));
await chmod(join(main, "bin", "pf.js"), 0o755);
await copyFile(join(root, "README.md"), join(main, "README.md"));
await writeFile(
  join(main, "package.json"),
  `${JSON.stringify(
    {
      name: NPM_PACKAGE,
      description: "Track project work done by coding agents in a git repository: stories, tasks, assignments, sessions and evidence.",
      ...common,
      bin: { pf: "bin/pf.js" },
      optionalDependencies: Object.fromEntries(PLATFORMS.map((p) => [`${NPM_PACKAGE}-${p.os}-${p.cpu}`, VERSION])),
      engines: { node: ">=18" },
    },
    null,
    2,
  )}\n`,
);
console.log(`npm packages for ${NPM_PACKAGE}@${VERSION} in ${npmDir}`);
