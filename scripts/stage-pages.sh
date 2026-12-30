#!/usr/bin/env bash
set -euo pipefail
destination="${1:?Pass the destination directory}"
mkdir -p "$destination/assets"
cp .nojekyll index.html privacy.html manifest.json styles.css sw.js app.js pwa.js theme.js \
  pullToRefresh.js installHint.js calendar-{api,cache,model,view}.js scene.js demo.js "$destination/"
cp assets/{icon.svg,icon-180.png,icon-192.png,icon-512.png,og.png} "$destination/assets/"
