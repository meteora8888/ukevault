#!/usr/bin/env bash
# Success gate: rebuild docs/ and check it is complete, consistent and committed.
set -uo pipefail
cd "$(dirname "$0")/.."
fail() { echo "FAIL: $*"; echo "status: FAIL"; exit 1; }

for f in src/app.js src/listen.js src/onset-worklet.js; do node --check "$f" || fail "$f has a syntax error"; done
node scripts/test-listen.mjs >/dev/null || fail "listening tests failed (run node scripts/test-listen.mjs)"
node -e 'JSON.parse(require("fs").readFileSync("src/songs.json","utf8"))' || fail "src/songs.json is not valid JSON"
node scripts/build.mjs >/dev/null || fail "build failed"

for f in index.html 404.html sitemap.xml robots.txt favicon.svg .nojekyll assets/site.css assets/app.js assets/songs.js assets/listen.js assets/onset-worklet.js; do
  [ -e "docs/$f" ] || fail "docs/$f missing"
done
for slug in $(node -e 'for (const s of require("./src/songs.json")) console.log(s.slug)'); do
  page="docs/tabs/$slug/index.html"
  [ -f "$page" ] || fail "$page missing"
  grep -q "data-song=\"$slug\"" "$page" || fail "$page does not preload $slug"
  grep -q "tabs/$slug/</loc>" docs/sitemap.xml || fail "$slug missing from sitemap"
done
if grep -rqF '{{' docs/*.html docs/tabs; then fail "unreplaced template placeholder in docs/"; fi
if grep -rqE 'yourdomain\.com|cdn\.tailwindcss\.com' docs; then fail "placeholder domain or Tailwind CDN left in docs/"; fi

if git rev-parse --git-dir >/dev/null 2>&1 && [ -n "$(git status --porcelain -- docs)" ]; then
  echo "note: docs/ changed by this build; commit it so GitHub Pages serves it"
fi
echo "status: PASS"
