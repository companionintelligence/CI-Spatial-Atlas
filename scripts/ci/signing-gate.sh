#!/usr/bin/env bash
# Decides whether a release job signs and uploads. It is told only whether each secret is set,
# never its value.
#
#   MODE=<dry-run|sign|upload> HAS_<NAME>=<true|false> ... \
#     signing-gate.sh <platform> NAME... [--shared NAME...] [--upload NAME...]
#
# The first names are the platform's own signing secrets. --shared names identifiers that another
# platform uses too (APPLE_TEAM_ID): signing needs them, but on their own they do not mean this
# platform is configured. --upload names the secrets that only an upload needs; they count in
# upload mode only.
#
# Writes ready=true|false (sign) and upload=true|false (upload) to $GITHUB_OUTPUT, or to stdout
# where that is not set, and says why in the run summary:
#   - a dry run, or none of the platform's own and upload secrets set: neither, and the job
#     builds unsigned;
#   - upload mode with the signing secrets but none of the upload secrets: the job signs, keeps
#     the artifact and does not upload.
# Fails, naming the missing secrets, when the platform is only partly configured: some signing
# secrets without the rest, upload secrets without the signing secrets, or only some of the upload
# secrets.
set -euo pipefail

platform=$1
shift
mode=${MODE:?MODE is not set}
case $mode in
  dry-run | sign | upload) ;;
  *)
    echo "::error::MODE must be dry-run, sign or upload, not '$mode'"
    exit 1
    ;;
esac

group=own
ownSet=0
uploadSet=0
# Missing names, each preceded by a space.
signingMissing=
uploadMissing=
for name in "$@"; do
  case $name in
    --shared)
      group=shared
      continue
      ;;
    --upload)
      group=upload
      continue
      ;;
  esac
  if [ "$group" = upload ] && [ "$mode" != upload ]; then continue; fi
  flag="HAS_$name"
  case ${!flag-} in
    true)
      if [ "$group" = own ]; then ownSet=$((ownSet + 1)); fi
      if [ "$group" = upload ]; then uploadSet=$((uploadSet + 1)); fi
      ;;
    false)
      if [ "$group" = upload ]; then
        uploadMissing="$uploadMissing $name"
      else
        signingMissing="$signingMissing $name"
      fi
      ;;
    *)
      # Not echoed: it could be a secret passed by mistake.
      echo "::error::$flag must be true or false"
      exit 1
      ;;
  esac
done

say() {
  echo "$1"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$1" >> "$GITHUB_STEP_SUMMARY"; fi
}

ready=false
upload=false
if [ "$mode" = dry-run ]; then
  say "$platform: dry run, so nothing is signed or uploaded and no signing secrets are read."
elif [ "$ownSet" -eq 0 ] && [ "$uploadSet" -eq 0 ]; then
  say "$platform: not signed or uploaded, because none of these secrets is set:$signingMissing$uploadMissing"
elif [ -n "$signingMissing" ]; then
  if [ "$uploadSet" -gt 0 ]; then signingMissing="$signingMissing$uploadMissing"; fi
  echo "::error::$platform signing is only partly configured. Missing secrets:$signingMissing"
  exit 1
elif [ "$uploadSet" -gt 0 ] && [ -n "$uploadMissing" ]; then
  echo "::error::$platform upload is only partly configured. Missing secrets:$uploadMissing"
  exit 1
else
  ready=true
  if [ "$uploadSet" -gt 0 ]; then
    upload=true
    say "$platform: signing and upload secrets are set."
  elif [ -n "$uploadMissing" ]; then
    say "$platform: signing secrets are set. Not uploading, because none of these secrets is set:$uploadMissing"
  else
    say "$platform: signing secrets are set."
  fi
fi

outputs() { printf 'ready=%s\nupload=%s\n' "$ready" "$upload"; }
# Outside Actions, print to the stdout we were given rather than reopening it by path.
if [ -n "${GITHUB_OUTPUT:-}" ]; then outputs >> "$GITHUB_OUTPUT"; else outputs; fi
