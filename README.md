# Visit Counter

A tiny Chrome extension that makes you say **why** before you open LinkedIn, X or Gmail.

Each time you open one of those sites (after 10+ minutes away), a full-screen gate shows:

- how many times you've opened that site today, on a green / yellow / red gauge
- a box where you type why you're here

Continue unlocks after 5 seconds and a reason. Counts reset at midnight. Everything stays in your browser (`chrome.storage.local`); nothing is sent anywhere.

## Better idea: have your agent build your own

It's ~400 lines. Rather than install mine, point your coding agent (Claude Code, Cursor, etc.) at this repo and ask it to build one that fits you: your sites, your rules, your thresholds.

## Install this one

1. Clone or download this repo.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.

## Slack and iMessage on Mac

The desktop Slack and Messages apps get the same gate from a small menu-bar
app in [`mac/`](mac/). Build and install it with `mac/build.sh` (needs the
Xcode command-line tools). Turn on "Open at Login" from its menu-bar menu, or
run `~/Applications/"Visit Counter.app"/Contents/MacOS/VisitCounter --open-at-login`.
