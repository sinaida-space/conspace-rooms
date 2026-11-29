#!/bin/sh
# Packs the committed tree as the local build sent to a venue, with BUILD.txt
# inside the archive and its SHA-256 checksum next to it.
# Usage: tools/pack-gallery.sh <version>
# Tests, tools and CI files stay out; the archive is what the rider promises.
set -eu
version=${1:?usage: tools/pack-gallery.sh <version>}

case "$version" in
  ''|*/*|*..*|*[!A-Za-z0-9._-]*)
    echo "error: version must use only letters, digits, '.', '_' or '-' (got: $version)" >&2
    exit 1
    ;;
esac

cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain)" ]; then
  echo "error: working tree is not clean; commit or stash changes before packing." >&2
  exit 1
fi

commit=$(git rev-parse HEAD)
packed_utc=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
name="conspace-rooms-$version"
mkdir -p dist

tmp=$(mktemp -d "${TMPDIR:-/tmp}/conspace-pack.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

zip_tmp="$tmp/$name.zip"
sha_tmp="$tmp/$name.zip.sha256"

git archive --format=zip --prefix="$name/" -o "$zip_tmp" HEAD \
  ':(exclude)tests' ':(exclude)tools' ':(exclude).github' ':(exclude).claude'

python3 - "$zip_tmp" "$name/BUILD.txt" "$version" "$commit" "$packed_utc" <<'PY'
import sys, zipfile
zip_path, member, version, commit, packed_utc = sys.argv[1:6]
body = (
    f"project: conspace-rooms\n"
    f"version: {version}\n"
    f"commit: {commit}\n"
    f"packed_utc: {packed_utc}\n"
    f"entry: http://127.0.0.1:4800/gallery.html?lang=ru\n"
)
with zipfile.ZipFile(zip_path, "a", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.writestr(member, body)
PY

if command -v shasum >/dev/null 2>&1; then
  (cd "$tmp" && shasum -a 256 "$name.zip" > "$sha_tmp")
elif command -v sha256sum >/dev/null 2>&1; then
  (cd "$tmp" && sha256sum "$name.zip" > "$sha_tmp")
else
  python3 - "$zip_tmp" "$name.zip" "$sha_tmp" <<'PY'
import hashlib, sys
h = hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest()
open(sys.argv[3], "w").write(f"{h}  {sys.argv[2]}\n")
PY
fi

mv "$zip_tmp" "dist/$name.zip"
mv "$sha_tmp" "dist/$name.zip.sha256"

if command -v shasum >/dev/null 2>&1; then
  (cd dist && shasum -a 256 -c "$name.zip.sha256" >/dev/null)
elif command -v sha256sum >/dev/null 2>&1; then
  (cd dist && sha256sum -c "$name.zip.sha256" >/dev/null)
fi

cat "dist/$name.zip.sha256"
