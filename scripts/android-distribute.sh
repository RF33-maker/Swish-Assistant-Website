#!/bin/sh
# Builds a signed release of the Android app and sends it to testers through
# Firebase App Distribution. Each run gets a higher version, so testers see
# it as an update.
#
#   scripts/android-distribute.sh "What changed in this build"
#
# Needs, once: the signing key (scripts/android-make-key.sh), android/app/google-services.json,
# and `npx firebase-tools login`. Testers are the "testers" group in the Firebase
# console (App Distribution › Testers & Groups); FIREBASE_GROUPS picks others.
set -e
cd "$(dirname "$0")/.."

APP_ID="1:14228841481:android:f80f92c3860e5e2c7744d8"   # Firebase's id for the Android app (not a secret)
GROUPS="${FIREBASE_GROUPS:-testers}"
NOTES="${1:-New test build}"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}"

[ -f android/app/google-services.json ] || { echo "android/app/google-services.json is missing: copy it in from the Firebase console."; exit 1; }
[ -f android/keystore.properties ] || [ -f "$HOME/.swish-android/keystore.properties" ] || { echo "No signing key yet: run scripts/android-make-key.sh first."; exit 1; }

echo "Building the web app and syncing it into Android…"
npx vite build --logLevel error
npx cap sync android >/dev/null

echo "Building the signed release…"
(cd android && ./gradlew assembleRelease -q)
APK=android/app/build/outputs/apk/release/app-release.apk
[ -f "$APK" ] || { echo "No signed APK came out (is the key set up?)."; exit 1; }

echo "Uploading to Firebase App Distribution (groups: $GROUPS)…"
npx -y firebase-tools@latest appdistribution:distribute "$APK" \
  --app "$APP_ID" --groups "$GROUPS" --release-notes "$NOTES"
