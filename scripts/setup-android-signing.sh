#!/usr/bin/env bash
# Generate a local Android release keystore + git-ignored keystore.properties.
# Requires: ANDROID_KEYSTORE_PASSWORD (and optionally ANDROID_KEY_ALIAS,
# ANDROID_KEY_PASSWORD; defaults: alias "matloo", key password = store password).
# Never prints passwords. Never run in CI with real secrets printed — CI decodes
# ANDROID_KEYSTORE_BASE64 instead (see .github/workflows/android.yml).
set -euo pipefail

APP_DIR="$(dirname "$0")/../src-tauri/gen/android/app"
KEYSTORE="$APP_DIR/matloo-release.keystore"
PROPERTIES="$APP_DIR/keystore.properties"
ALIAS="${ANDROID_KEY_ALIAS:-matloo}"
: "${ANDROID_KEYSTORE_PASSWORD:?set ANDROID_KEYSTORE_PASSWORD}"
KEY_PASSWORD="${ANDROID_KEY_PASSWORD:-$ANDROID_KEYSTORE_PASSWORD}"

mkdir -p "$APP_DIR"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -alias "$ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$ANDROID_KEYSTORE_PASSWORD" \
    -keypass "$KEY_PASSWORD" \
    -dname "CN=Matloo, OU=Matloo, O=Matloo, L=Unknown, ST=Unknown, C=XX" >/dev/null
  echo "generated $KEYSTORE"
fi

cat > "$PROPERTIES" <<EOF
storeFile=matloo-release.keystore
storePassword=$ANDROID_KEYSTORE_PASSWORD
keyAlias=$ALIAS
keyPassword=$KEY_PASSWORD
EOF
chmod 600 "$KEYSTORE" "$PROPERTIES" 2>/dev/null || true
echo "wrote $PROPERTIES (git-ignored; storeFile resolved relative to $APP_DIR)"
