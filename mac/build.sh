#!/bin/zsh
# Builds Visit Counter.app and installs it to ~/Applications, then starts it.
set -euo pipefail
cd "${0:A:h}"
APP="build/Visit Counter.app"
rm -rf build && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -o "$APP/Contents/MacOS/VisitCounter" VisitCounter.swift
cp Info.plist "$APP/Contents/Info.plist"
[[ -f ../icons/icon128.png ]] && sips -s format icns ../icons/icon128.png --out "$APP/Contents/Resources/AppIcon.icns" >/dev/null
codesign --force --sign - "$APP"
mkdir -p ~/Applications
pkill -x VisitCounter 2>/dev/null || true
rm -rf ~/Applications/"Visit Counter.app"
cp -R "$APP" ~/Applications/
open ~/Applications/"Visit Counter.app"
echo "Installed ~/Applications/Visit Counter.app"
