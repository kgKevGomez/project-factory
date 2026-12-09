/** Content of `templates/pf-verify.yml`, embedded so the compiled binary can install it with `pf link --ci`. */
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
      - run: pf evidence verify
        env:
          PF_DRIVER: ci@github-actions
`;
