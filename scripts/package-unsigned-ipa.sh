#!/bin/bash
set -euo pipefail

APP_PATH="${1:?Usage: package-unsigned-ipa.sh /path/to/App.app /path/to/output.ipa}"
OUTPUT_PATH="${2:?Usage: package-unsigned-ipa.sh /path/to/App.app /path/to/output.ipa}"
APP_NAME="$(basename "$APP_PATH")"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/package-agent-ipa.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

if [[ ! -d "$APP_PATH" || ! -f "$APP_PATH/Info.plist" ]]; then
  echo "ERROR: app bundle or Info.plist not found: $APP_PATH" >&2
  exit 1
fi
if [[ -e "$APP_PATH/_CodeSignature" ]]; then
  echo "ERROR: expected an unsigned app bundle; found _CodeSignature." >&2
  exit 1
fi
if [[ -e "$OUTPUT_PATH" ]]; then
  echo "ERROR: refusing to overwrite existing output: $OUTPUT_PATH" >&2
  exit 1
fi

mkdir -p "$(dirname "$OUTPUT_PATH")" "$STAGE/Payload"
ditto "$APP_PATH" "$STAGE/Payload/$APP_NAME"
ditto -c -k --sequesterRsrc --keepParent "$STAGE/Payload" "$OUTPUT_PATH"
unzip -tq "$OUTPUT_PATH"
unzip -Z1 "$OUTPUT_PATH" | grep -Fx "Payload/$APP_NAME/Info.plist" >/dev/null
echo "Unsigned IPA: $OUTPUT_PATH"
ls -lh "$OUTPUT_PATH"
shasum -a 256 "$OUTPUT_PATH"
