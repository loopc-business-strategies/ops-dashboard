#!/usr/bin/env bash
# Build Nexa iOS release IPA on macOS CI (GitHub Actions). Requires signing env vars.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

: "${APPLE_TEAM_ID:?APPLE_TEAM_ID is required}"
: "${IOS_BUNDLE_ID:=com.loopc.nexa}"

PROFILE_NAME="${IOS_PROVISIONING_PROFILE_NAME:-Nexa App Store}"
PROFILE_UUID="${IOS_PROVISIONING_PROFILE_UUID:-}"
CODE_SIGN_IDENTITY="${IOS_CODE_SIGN_IDENTITY:-Apple Distribution}"

# App Store Connect rejects uploads unless CFBundleVersion > last uploaded (was 9).
# Prefer explicit IOS_BUILD_NUMBER; otherwise GITHUB_RUN_NUMBER + 10.
if [[ -z "${IOS_BUILD_NUMBER:-}" ]]; then
  IOS_BUILD_NUMBER="$(( ${GITHUB_RUN_NUMBER:-0} + 10 ))"
fi
export IOS_BUILD_NUMBER
MARKETING_VERSION="${IOS_MARKETING_VERSION:-1.0.2}"
echo "Using iOS buildNumber=${IOS_BUILD_NUMBER} marketingVersion=${MARKETING_VERSION}"

echo "==> Prebuild iOS native project"
npx expo prebuild --platform ios --non-interactive

WORKSPACE="$(find ios -maxdepth 1 -name '*.xcworkspace' | head -n 1)"
if [[ -z "$WORKSPACE" ]]; then
  echo "No .xcworkspace found under ios/"
  exit 1
fi
SCHEME="$(basename "$WORKSPACE" .xcworkspace)"
echo "Using workspace=$WORKSPACE scheme=$SCHEME"
echo "Using team=$APPLE_TEAM_ID profile=\"$PROFILE_NAME\" uuid=${PROFILE_UUID:-unknown}"

echo "==> CocoaPods"
cd ios
pod install --repo-update
cd "$ROOT"

ARCHIVE_PATH="$ROOT/build/Nexa.xcarchive"
EXPORT_PATH="$ROOT/build/export"
IPA_PATH="$EXPORT_PATH/Nexa.ipa"
EXPORT_OPTIONS="$ROOT/build/export-options.plist"
mkdir -p "$ROOT/build"

# Keep export options in sync with the installed profile name (EAS/local names often include a timestamp).
cat > "$EXPORT_OPTIONS" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store</string>
  <key>uploadSymbols</key>
  <true/>
  <key>signingStyle</key>
  <string>manual</string>
  <key>teamID</key>
  <string>${APPLE_TEAM_ID}</string>
  <key>provisioningProfiles</key>
  <dict>
    <key>${IOS_BUNDLE_ID}</key>
    <string>${PROFILE_NAME}</string>
  </dict>
</dict>
</plist>
EOF

ARCHIVE_ARGS=(
  -workspace "$WORKSPACE"
  -scheme "$SCHEME"
  -configuration Release
  -archivePath "$ARCHIVE_PATH"
  -destination 'generic/platform=iOS'
  CODE_SIGN_STYLE=Manual
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID"
  PRODUCT_BUNDLE_IDENTIFIER="$IOS_BUNDLE_ID"
  CODE_SIGN_IDENTITY="$CODE_SIGN_IDENTITY"
  PROVISIONING_PROFILE_SPECIFIER="$PROFILE_NAME"
  CURRENT_PROJECT_VERSION="$IOS_BUILD_NUMBER"
  MARKETING_VERSION="$MARKETING_VERSION"
)
if [[ -n "$PROFILE_UUID" ]]; then
  ARCHIVE_ARGS+=(PROVISIONING_PROFILE="$PROFILE_UUID")
fi

echo "==> xcodebuild archive"
xcodebuild "${ARCHIVE_ARGS[@]}" archive

echo "==> xcodebuild exportArchive"
xcodebuild \
  -exportArchive \
  -archivePath "$ARCHIVE_PATH" \
  -exportPath "$EXPORT_PATH" \
  -exportOptionsPlist "$EXPORT_OPTIONS"

if [[ ! -f "$IPA_PATH" ]]; then
  FOUND="$(find "$EXPORT_PATH" -maxdepth 1 -name '*.ipa' | head -n 1)"
  if [[ -n "$FOUND" ]]; then
    cp "$FOUND" "$IPA_PATH"
  else
    echo "IPA not found in $EXPORT_PATH"
    exit 1
  fi
fi

echo "IPA ready: $IPA_PATH"
