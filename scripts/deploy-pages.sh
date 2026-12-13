#!/usr/bin/env bash
# Build and publish the game to GitHub Pages (gh-pages branch).
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
touch dist/.nojekyll
tmp=$(mktemp -d)
cp -r dist/. "$tmp/"
cd "$tmp"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$OLDPWD" config user.name)" -c user.email="$(git -C "$OLDPWD" config user.email)" commit -qm "Deploy Artillery Eras to GitHub Pages"
git push -f "$(git -C "$OLDPWD" remote get-url origin)" gh-pages
echo "Published: https://arpanguria083-ux.github.io/artillery-eras/"
