import pkg from "../../../package.json" with { type: "json" };

export const VERSION: string = pkg.version;

/** The npm package pf is published as. Each platform's binary is in `<NPM_PACKAGE>-<platform>-<arch>`. */
export const NPM_PACKAGE = "@kgkevgomez/pf";

/** The command that installs this version of pf, as the CI workflows pf writes run it. */
export const INSTALL_PF = `npm install --global ${NPM_PACKAGE}@${VERSION}`;
