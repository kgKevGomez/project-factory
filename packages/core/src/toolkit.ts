import pkg from "../../../package.json" with { type: "json" };

/** The GitHub repository pf is released from. Its root holds the action that installs pf on a runner. */
export const TOOLKIT_REPO = "kgKevGomez/project-factory";

export const VERSION: string = pkg.version;

/** The `uses:` value of the workflow step that puts this version of pf on a runner's path. */
export const SETUP_PF_ACTION = `${TOOLKIT_REPO}@v${VERSION}`;
