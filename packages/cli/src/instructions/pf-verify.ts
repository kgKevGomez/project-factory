import { SETUP_PF_ACTION } from "@pf/core";

/**
 * The workflow `pf link --ci` installs in a code repo. It writes to the project factory, which is
 * another repository, so it needs the PF_FACTORY_TOKEN secret: a token that can push to it.
 */
export const PF_VERIFY_WORKFLOW = `name: pf verify
on:
  push:
    branches: [main]
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: ${SETUP_PF_ACTION}
        with:
          factory-token: \${{ secrets.PF_FACTORY_TOKEN }}
      - run: pf evidence verify
        env:
          PF_DRIVER: ci@github-actions
`;
