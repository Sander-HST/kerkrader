#!/usr/bin/env bash
set -euo pipefail

verify="$(cd "$(dirname "$0")/.." && pwd)/scripts/verify-release.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q
git config user.name "Release Test"
git config user.email "release-test@example.invalid"
git commit -qm "Initial release" --allow-empty
first="$(git rev-parse HEAD)"
git tag v1.0.0
git tag -a v1.0.1 -m "Annotated tag"
git commit -qm "Next release" --allow-empty
second="$(git rev-parse HEAD)"
git tag v1.0.2
git checkout -q "$first"

bash "$verify" v1.0.0 refs/heads/release/1.0 "$first"
bash "$verify" v1.0.1 refs/heads/release/1.0 "$first"

expect_failure() {
  if bash "$verify" "$@"; then
    echo "Unexpected success: $*" >&2
    exit 1
  fi
}

expect_failure v1.0.0 refs/heads/main "$first"
expect_failure v1.0.0 refs/tags/v1.0.0 "$first"
expect_failure v1.0.0 refs/heads/release/2.0 "$first"
expect_failure v1.0.2 refs/heads/release/1.0 "$first"
expect_failure v1.0.0 refs/heads/release/1.0 "$second"
expect_failure v1.0.3 refs/heads/release/1.0 "$first"
expect_failure v1.0.0-rc.1 refs/heads/release/1.0 "$first"
expect_failure v01.0.0 refs/heads/release/1.0 "$first"
echo "Release guard tests passed."
