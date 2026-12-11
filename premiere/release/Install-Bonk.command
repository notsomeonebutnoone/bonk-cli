#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
package="$PWD/Bonk-__VERSION__-macos.zxp"
installer='/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/macOS/UnifiedPluginInstallerAgent'
printf '\nBonk for Premiere Pro 2026\nchiragvenkatesh.com\n\n'
if [ ! -f "$package" ]; then
  printf 'Keep this installer beside Bonk-__VERSION__-macos.zxp.\n'
  read -r -p 'Press Return to close. ' ignored
  exit 1
fi
if [ ! -x "$installer" ]; then
  printf 'Install or update Adobe Creative Cloud desktop, then run this installer again.\n'
  read -r -p 'Press Return to close. ' ignored
  exit 1
fi
printf 'Close Premiere Pro before continuing. This installs the signed Bonk extension.\n'
read -r -p 'Install Bonk? [y/N] ' answer
case "$answer" in y|Y|yes|YES) ;; *) exit 0 ;; esac
if "$installer" --install "$package"; then
  printf '\nInstalled. Open Premiere > Window > Extensions > Bonk.\n'
else
  result=$?
  printf '\nAdobe could not install Bonk (code %s). Check Creative Cloud is current and signed in.\n' "$result"
  read -r -p 'Press Return to close. ' ignored
  exit "$result"
fi
read -r -p 'Press Return to close. ' ignored
