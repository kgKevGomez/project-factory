#!/bin/sh
# Installs pf from the releases of kgKevGomez/project-factory, or updates it. Run it again to update.
# Needs the GitHub CLI (gh), logged in with access to that repository.
#
#   gh api repos/kgKevGomez/project-factory/contents/install.sh -H "Accept: application/vnd.github.raw" | sh
#
# PF_VERSION   a release tag such as v0.1.0 (default: the latest release)
# PF_BIN_DIR   where to put pf (default: ~/.local/bin)
set -eu

repo=kgKevGomez/project-factory
version="${PF_VERSION:-}"
bin_dir="${PF_BIN_DIR:-$HOME/.local/bin}"

fail() {
  echo "pf install: $*" >&2
  exit 1
}

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "no pf build for $(uname -s); build it from source (see the README)" ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch=arm64 ;;
  x86_64 | amd64) arch=x64 ;;
  *) fail "no pf build for $(uname -m); build it from source (see the README)" ;;
esac
asset="pf-$os-$arch"

command -v gh >/dev/null 2>&1 || fail "install the GitHub CLI (https://cli.github.com) and run: gh auth login"
gh auth status >/dev/null 2>&1 || fail "log in to GitHub first: gh auth login"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# With no tag, gh downloads from the latest release.
gh release download ${version:+"$version"} --repo "$repo" --pattern "$asset" --dir "$tmp" ||
  fail "could not download $asset${version:+ for $version} from $repo"

chmod +x "$tmp/$asset"
mkdir -p "$bin_dir"
mv "$tmp/$asset" "$bin_dir/pf"
echo "Installed $("$bin_dir/pf" --version | sed 's/^/pf /') in $bin_dir/pf"

case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) echo "Add $bin_dir to your PATH, for example: echo 'export PATH=\"$bin_dir:\$PATH\"' >> ~/.zshrc" ;;
esac
