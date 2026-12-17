# Visit Counter

A tiny Chrome extension that makes you **pause** before you open LinkedIn, X or Gmail.

Each time you open one of those sites (after 10+ minutes away), a full-screen gate shows:

- how many times you've opened that site today, on a green / yellow / red gauge
- how many times you opened it yesterday

Continue unlocks after 3 seconds (2.5 for Gmail). Counts reset at midnight. Everything stays in your browser (`chrome.storage.local`); nothing is sent anywhere.

## Better idea: have your agent build your own

It's ~400 lines. Rather than install mine, point your coding agent (Claude Code, Cursor, etc.) at this repo and ask it to build one that fits you: your sites, your rules, your thresholds.

## Install this one

1. Clone or download this repo.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.

## Slack and iMessage on Mac

The desktop Slack and Messages apps get a similar gate, which also asks
why you're there, from a small menu-bar app in [`mac/`](mac/). Build and install it with `mac/build.sh` (needs the
Xcode command-line tools). Turn on "Open at Login" from its menu-bar menu, or
run `~/Applications/"Visit Counter.app"/Contents/MacOS/VisitCounter --open-at-login`.

**Cancel.** Changed your mind? Click "Cancel, I don't need it" (or press
Esc) on the gate. That visit isn't counted and the app is hidden.

**Let an agent in.** To let an AI agent use iMessage for you without the gate
(and without counting it), have it run this first:

```bash
~/Applications/"Visit Counter.app"/Contents/MacOS/VisitCounter --agent-pass 10
```

That opens iMessage to agents for 10 minutes (60 at most; add `slack` for
Slack instead). `--agent-done` ends it early. While a pass is on, a blue pill
says "Agent on iMessage". When it ends, whoever opens the app next gets the
gate as usual.
