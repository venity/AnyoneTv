#!/bin/bash
# Packages the TV app, then installs and starts it.
#   bash scripts/build-tv.sh               -> install on the default ares device
#   bash scripts/build-tv.sh tv            -> install on the ares device named "tv" (see ares-setup-device --list)
#   bash scripts/build-tv.sh --package     -> only build the .ipk (install it e.g. with webOS Dev Manager)
#   bash scripts/build-tv.sh tv --my       -> also include your own device ID (your own TV only, never share!)
#   ... --my --local-update                -> updates come from this computer, for testing (scripts/serve-update.mjs)
# App id: io.github.venity.anyonetv
# Output: dist/<version>/     everything to upload to the GitHub release: AnyoneTV_<version>.ipk, update.json, update-<version>.json.gz
#         dist/my/<version>/  AnyoneTV_<version>_my.ipk, never for a release (with --local-update also the update files)
#   (older versions stay, files with the same name are overwritten)
# By default the package contains no personal data; you sign in on the TV, in the app.
set -e
cd "$(dirname "$0")/.."
OWN=""
LOCAL=""
PKG_ONLY=""
ARGS=()
for a in "$@"; do
  case "$a" in
    --my) OWN=1 ;;
    --local-update) LOCAL=1 ;;
    --package) PKG_ONLY=1 ;;
    *) ARGS+=("$a") ;;
  esac
done
DEVICE="${ARGS[0]}"
DEV_ARGS=()
[ -n "$DEVICE" ] && DEV_ARGS=(-d "$DEVICE")

command -v ares-package >/dev/null || { echo "webOS CLI not found (npm install -g @webos-tools/cli)"; exit 1; }

APP_ID=io.github.venity.anyonetv

node scripts/make-tv-config.mjs ${OWN:+--my} ${LOCAL:+--local-update}
node scripts/stage-brand.mjs
rm -rf build/out && mkdir -p build/out
ares-package build/app build/service -o build/out
VER=$(node -p "require('./build/app/appinfo.json').version")
OUT="dist/$VER"
[ -n "$OWN" ] && OUT="dist/my/$VER"
mkdir -p "$OUT"
IPK="$OUT/AnyoneTV_${VER}${OWN:+_my}.ipk"
mv build/out/*.ipk "$IPK"
echo "Package: $IPK"
# for the in-app update; no personal data in it
if [ -z "$OWN" ] || [ -n "$LOCAL" ]; then node scripts/make-update.mjs "$OUT"; fi
if [ -n "$PKG_ONLY" ]; then echo "Install it with webOS Dev Manager (Apps -> Install -> this file)."; exit 0; fi
ares-install "${DEV_ARGS[@]}" "$IPK"
ares-launch "${DEV_ARGS[@]}" "$APP_ID"
echo "Done. Logs: ares-inspect ${DEVICE:+-d $DEVICE }--app $APP_ID  (app)"
