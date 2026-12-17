#!/usr/bin/env bash
set -euo pipefail

# Publish Luas to GitHub Pages.
#
# `main` is the working branch and is never published directly — a push to
# main does not touch the live site. This script runs the tests, stamps the
# version <meta> in index.html and the cache version in sw.js, tags the
# release, and publishes a fixed whitelist of static site files to a separate
# `public` branch (so test/, tools/ and this script never reach the web).
#
#   Settings → Pages → Build and deployment → Source: Deploy from a branch
#   Branch: public, /(root)
#
# Usage:
#   ./publish.sh --no-push             # show the next version and URL without touching git
#   ./publish.sh                       # test, stamp version, tag it, push main + tag + public
#   ./publish.sh --version v1.0        # same, but publish an explicit version (e.g. 1.0)

NO_PUSH=false
VERSION_ARG=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-push) NO_PUSH=true; shift ;;
    --version) VERSION_ARG="${2:-}"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

URL="https://ptaylor.github.io/luas/"
PAGES_BRANCH="${PUBLISH_BRANCH:-public}"

# Everything the browser loads at run time.
SITE_FILES=(
  index.html
  manifest.webmanifest
  sw.js
  js
  icons
)

# --- Next version from the latest tag (or an explicit --version) ---
if [[ -n "$VERSION_ARG" ]]; then
  if [[ ! "$VERSION_ARG" =~ ^v[0-9]+\.[0-9]+$ ]]; then
    echo "Version must look like v1.0" >&2
    exit 1
  fi
  NEXT_VERSION="$VERSION_ARG"
else
  LATEST_TAG=$(git describe --tags --abbrev=0 2>/dev/null || echo "v0.0")
  if [[ "$LATEST_TAG" =~ ^v([0-9]+)\.([0-9]+)$ ]]; then
    MAJOR="${BASH_REMATCH[1]}"
    MINOR="${BASH_REMATCH[2]}"
    NEXT_VERSION="v${MAJOR}.$((MINOR + 1))"
  else
    NEXT_VERSION="v1.0"
  fi
fi

if $NO_PUSH; then
  echo "Next version: ${NEXT_VERSION}"
  echo "Would test, stamp ${NEXT_VERSION}, tag it, and publish ${PAGES_BRANCH} → ${URL}"
  exit 0
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree is not clean — commit or stash before publishing." >&2
  exit 1
fi

# Gate the release on the engine and PWA tests.
node --test

# --- Stamp the version into the page and bump the service-worker cache version
# too: the shell cache is cache-first, so a release must invalidate it or
# installed devices keep serving a stale page. ---
sed -i.bak "s|content=\"v[0-9][0-9.]*\"|content=\"${NEXT_VERSION}\"|" index.html
sed -i.bak "s|const VERSION = \"v[0-9][0-9.]*\";|const VERSION = \"${NEXT_VERSION}\";|" sw.js
rm -f index.html.bak sw.js.bak
if ! git diff --quiet -- index.html sw.js; then
  git add index.html sw.js
  git commit -m "Bump version to ${NEXT_VERSION}" \
    --trailer "Assisted-by=Claude Code (DeepSeek Flash / deepseek-flash, effort: high)" \
    --trailer "Co-Authored-By=Claude Code <noreply@anthropic.com>"
fi

git tag -a "$NEXT_VERSION" -m "Release ${NEXT_VERSION}"

# --- Publish the site files as a fresh snapshot on the public branch ---
# Stage only SITE_FILES into a throwaway index and commit that tree, so the
# published branch holds the site and nothing else.
TMP_INDEX="$(mktemp)"
trap 'rm -f "$TMP_INDEX"' EXIT
GIT_INDEX_FILE="$TMP_INDEX" git read-tree --empty

for f in "${SITE_FILES[@]}"; do
  if [[ -f "$f" ]]; then
    GIT_INDEX_FILE="$TMP_INDEX" git add "$f"
  elif [[ -d "$f" && -n "$(find "$f" -type f -print -quit)" ]]; then
    GIT_INDEX_FILE="$TMP_INDEX" git add "$f"
  else
    echo "Missing site file: $f" >&2
    exit 1
  fi
done

TREE=$(GIT_INDEX_FILE="$TMP_INDEX" git write-tree)
PARENT=""
if git rev-parse --verify "origin/${PAGES_BRANCH}" >/dev/null 2>&1; then
  PARENT="-p $(git rev-parse "origin/${PAGES_BRANCH}")"
fi
COMMIT=$(git commit-tree "$TREE" $PARENT -m "Publish ${NEXT_VERSION}" \
  -m "Assisted-by: Claude Code (DeepSeek Flash / deepseek-flash, effort: high)" \
  -m "Co-Authored-By: Claude Code <noreply@anthropic.com>")

git push origin "$COMMIT:refs/heads/${PAGES_BRANCH}"
git push
git push origin "$NEXT_VERSION"

echo ""
echo "Published ${NEXT_VERSION} → ${URL}"
