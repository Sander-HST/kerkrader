#!/usr/bin/env bash
# A deployment is only valid for a stable tag on the selected release-branch commit.
set -euo pipefail

version="${1:?version required}"
ref="${2:?branch ref required}"
commit="${3:?commit required}"

if [[ ! "$version" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "Expected a stable version such as v1.0.0." >&2
  exit 1
fi

release_ref="refs/heads/release/${BASH_REMATCH[1]}.${BASH_REMATCH[2]}"
if [[ "$ref" != "$release_ref" ]]; then
  echo "Select the matching release/major.minor branch in Run workflow." >&2
  exit 1
fi

tag_commit="$(git rev-parse --verify "refs/tags/$version^{commit}")"
if [[ "$tag_commit" != "$commit" || "$(git rev-parse HEAD)" != "$commit" ]]; then
  echo "The version tag must point to the exact selected release commit." >&2
  exit 1
fi

echo "Verified $version at $commit on $ref."
