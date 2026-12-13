#!/usr/bin/env node
// The `pf` command of the npm package: runs the binary from the platform package npm installed with it.
"use strict";
const { spawn } = require("node:child_process");

const pkg = `${require("../package.json").name}-${process.platform}-${process.arch}`;
let bin;
try {
  bin = require.resolve(`${pkg}/bin/pf`);
} catch {
  console.error(
    `pf: ${pkg} is not installed. pf is built for darwin and linux on arm64 and x64; on those, reinstall without --omit=optional.`,
  );
  process.exit(1);
}

const child = spawn(bin, process.argv.slice(2), { stdio: "inherit" });
// The terminal sends Ctrl-C to pf as well; wait for it to stop. Signals sent to this process alone are passed on.
process.on("SIGINT", () => {});
for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", (err) => {
  console.error(`pf: ${err.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  if (signal) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  } else process.exit(code ?? 1);
});
