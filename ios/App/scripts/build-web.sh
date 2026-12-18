#!/bin/sh
# Xcode "Build web app" phase. Runs before "Copy Bundle Resources" so the app
# never ships stale web files: rebuilds dist/ with vite when the web source has
# changed since the last build, then copies it into App/public.
# Set SWISH_SKIP_WEB_BUILD=1 in the scheme's environment to pack App/public as it is.
set -e

if [ "${SWISH_SKIP_WEB_BUILD:-}" = "1" ]; then
  echo "note: SWISH_SKIP_WEB_BUILD=1, packing App/public as it is"
  exit 0
fi

# Xcode doesn't load the shell profile, so look for node in the usual places.
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >/dev/null
fi
if ! command -v node >/dev/null 2>&1; then
  echo "error: Build web app: node not found. Install Node, or set SWISH_SKIP_WEB_BUILD=1 to pack App/public as it is."
  exit 1
fi

cd "${SRCROOT}/../.."

# dist/index.html is written last by vite, so it marks the last good build.
# Directories are included so added or deleted files count as changes.
STAMP="dist/index.html"
CHANGED=""
if [ -f "$STAMP" ]; then
  CHANGED="$(find client shared package.json package-lock.json vite.config.ts tailwind.config.cjs postcss.config.js \
    -newer "$STAMP" -not -name '.DS_Store' 2>/dev/null | head -1)"
fi

if [ ! -f "$STAMP" ] || [ -n "$CHANGED" ]; then
  echo "Building the web app${CHANGED:+ (changed: $CHANGED)}"
  npx vite build --logLevel warn || {
    echo "error: Build web app: vite build failed, see the lines above."
    exit 1
  }
else
  echo "Web app unchanged since the last build, skipping vite"
fi

npx cap copy ios || {
  echo "error: Build web app: cap copy failed, see the lines above."
  exit 1
}
