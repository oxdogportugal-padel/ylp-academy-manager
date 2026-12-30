#!/bin/sh
# Prepares what is deployed.
#   sh tools/pack.sh copy   copies the API's code into functions/background/api
#   sh tools/pack.sh        that, and the three zips for uploading by hand (dist/)
set -e
cd "$(dirname "$0")/.."
B=functions/background/api
rm -rf "$B"; mkdir -p "$B"
cp functions/api/*.js "$B"/
[ "$1" = copy ] && exit 0
mkdir -p dist
for f in api background; do
  (cd "functions/$f" && npm ci --omit=dev --no-audit --no-fund >/dev/null
   rm -f "../../dist/$f-function.zip"; zip -qr "../../dist/$f-function.zip" . -x '.*')
done
rm -f dist/bandeja-slate-client.zip
(cd client && zip -q ../dist/bandeja-slate-client.zip index.html admin.html 404.html admin/index.html app/index.html guia/Bandeja-Guia.pdf)
ls -l dist
