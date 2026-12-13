import { INSTALL_PF } from "@pf/core";

/**
 * The workflow `pf link --ci` installs in a code repo. It writes to the project factory, which is
 * another repository, so it needs the PF_FACTORY_TOKEN secret: a token that can push to it. The
 * project factory remote in .pf.yml may be an SSH or an HTTPS URL; both are sent through the token.
 */
export const PF_VERIFY_WORKFLOW = `name: pf verify
on:
  push:
    branches: [main]
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          persist-credentials: false
      - name: Reach the project factory with PF_FACTORY_TOKEN
        env:
          TOKEN: \${{ secrets.PF_FACTORY_TOKEN }}
        run: |
          git config --global url."https://x-access-token:\${TOKEN}@github.com/".insteadOf "git@github.com:"
          git config --global --add url."https://x-access-token:\${TOKEN}@github.com/".insteadOf "https://github.com/"
      - run: ${INSTALL_PF}
      - run: pf evidence verify
        env:
          PF_DRIVER: ci@github-actions
`;
