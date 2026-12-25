#!/bin/bash
# Tries one candidate for the change on the stand-in shop.
#
#   bash stand-in-check.sh <PrestaShop folder> <work folder> <port> none|templates|script|both|change [single]
#
# "none" is the unchanged code, "change" is a PrestaShop folder that already has the change. PLAYWRIGHT and BROWSERS are passed on to check.js.
here="$(cd "$(dirname "$0")" && pwd)"
from="$1"; work="$2"; port="$3"; candidate="$4"; single="$5"
variant=after; [ "$candidate" = none ] && variant=before
languages=3; [ "$single" = single ] && languages=1
files="$work/$candidate"

# A folder that already exists is used as it is, so a deliberately broken copy can be checked too.
[ -d "$files" ] || node "$here/candidate.js" "$from" "$files" "$candidate" || exit 2

node "$here/stand-in-shop.js" "$files" "$port" "$languages" > "$files.shop.txt" 2>&1 &
shop=$!
trap 'kill $shop 2>/dev/null' EXIT
for _ in $(seq 25); do
  kill -0 $shop 2>/dev/null || { cat "$files.shop.txt"; exit 3; }
  curl -s -m 1 -o /dev/null "http://127.0.0.1:$port/admin-dev/" && break
  sleep 0.2
done

# The stand-in accepts any login.
URL_BO="http://127.0.0.1:$port/admin-dev/" BO_EMAIL=anyone BO_PASSWORD=anything OUT="$files.results" \
  timeout 170 node "$here/check.js" "$variant" $single
