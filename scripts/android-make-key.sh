#!/bin/sh
# Makes the Android release signing key, once. Every build you give testers,
# and later Google Play, is signed with it: keep ~/.swish-android backed up.
# Losing the key means the app can't be updated on phones that have it.
#
# Asks for one password (typed, not shown) and writes:
#   ~/.swish-android/swish-release.jks     the key
#   ~/.swish-android/keystore.properties   where the build finds it (readable by you only)
set -e
DIR="$HOME/.swish-android"
KEY="$DIR/swish-release.jks"
PROPS="$DIR/keystore.properties"
KEYTOOL="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}/bin/keytool"

if [ -f "$KEY" ]; then
  echo "A key already exists at $KEY. Not making another: builds signed with a new key can't update the old ones."
  exit 1
fi
mkdir -p "$DIR" && chmod 700 "$DIR"

printf "Choose a password for the key (at least 6 characters): "
stty -echo; read -r PASS; stty echo; echo
printf "Type it again: "
stty -echo; read -r PASS2; stty echo; echo
[ "$PASS" = "$PASS2" ] || { echo "The two didn't match. Nothing was made."; exit 1; }
[ ${#PASS} -ge 6 ] || { echo "Too short. Nothing was made."; exit 1; }

# Through the environment, so the password never shows in the process list.
SWISH_KEY_PASS="$PASS" "$KEYTOOL" -genkeypair -v -keystore "$KEY" -alias swish -keyalg RSA -keysize 4096 -validity 36500 \
  -storepass:env SWISH_KEY_PASS -keypass:env SWISH_KEY_PASS \
  -dname "CN=Swish Assistant, O=Automated Athlete Ltd, C=GB" >/dev/null 2>&1

umask 077
cat > "$PROPS" <<PROPS
storeFile=$KEY
storePassword=$PASS
keyAlias=swish
keyPassword=$PASS
PROPS
chmod 600 "$KEY" "$PROPS"
echo "Done. Key: $KEY"
echo "Back up the whole $DIR folder somewhere safe (a password manager or an encrypted drive)."
