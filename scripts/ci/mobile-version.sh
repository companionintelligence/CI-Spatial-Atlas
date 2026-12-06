#!/usr/bin/env bash
# Picks the version, build number, Xcode version and macOS runner of a mobile release.
#
#   VERSION_NAME= BUILD_NUMBER= XCODE_VERSION= mobile-version.sh <version.xcconfig>
#
# An empty VERSION_NAME or BUILD_NUMBER keeps the value in the xcconfig, which both store builds
# read. An empty XCODE_VERSION means 26.6. Writes version, build, xcode and runner to
# $GITHUB_OUTPUT, or to stdout where that is not set.
set -euo pipefail

config=$1
fail() {
  echo "::error::$1"
  exit 1
}
# setting <name>: the value of the first line "<name> = <value>" in the xcconfig.
setting() {
  sed -nE "s/^$1[[:space:]]*=[[:space:]]*([^[:space:]]+).*$/\1/p" "$config" | sed -n 1p
}

version=${VERSION_NAME:-$(setting MARKETING_VERSION)}
build=${BUILD_NUMBER:-$(setting CURRENT_PROJECT_VERSION)}
xcode=${XCODE_VERSION:-26.6}

# One to three dot-separated numbers: App Store Connect takes no more.
versionPattern='^[0-9]{1,4}(\.[0-9]{1,4}){0,2}$'
[[ $version =~ $versionPattern ]] || fail "version_name must be one to three dot-separated numbers, such as 1.0.1, not '$version'"
# Google Play's versionCode is at most 2100000000.
buildPattern='^[1-9][0-9]{0,9}$'
[[ $build =~ $buildPattern ]] && [ "$build" -le 2100000000 ] ||
  fail "build_number must be a whole number from 1 to 2100000000, not '$build'"
xcodePattern='^(26|27)(\.[0-9]{1,2}){0,2}$'
[[ $xcode =~ $xcodePattern ]] || fail "xcode_version must be a 26.x or 27.x release, such as 26.6 or 27.2, not '$xcode'"
case $xcode in
  27*) runner="xcode-27" ;;
  *) runner="macos-26" ;;
esac

outputs() { printf 'version=%s\nbuild=%s\nxcode=%s\nrunner=%s\n' "$version" "$build" "$xcode" "$runner"; }
if [ -n "${GITHUB_OUTPUT:-}" ]; then outputs >> "$GITHUB_OUTPUT"; else outputs; fi
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "Version $version, build $build. iOS builds with Xcode $xcode on $runner." >> "$GITHUB_STEP_SUMMARY"
fi
