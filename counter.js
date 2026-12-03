// LinkedIn Visit Counter
// A "visit" starts when a LinkedIn page opens (or a LinkedIn tab comes back
// into view) after 10+ minutes with no LinkedIn tab visible. Each visit shows
// a full-screen "visit #N today" pause for 5 seconds. Counts reset at local
// midnight and are kept per day in chrome.storage.local.

(() => {
  const GAP_MS = 10 * 60 * 1000; // away this long = a new visit
  const HEARTBEAT_MS = 30 * 1000; // how often a visible tab says "still here"
  const PAUSE_SECONDS = 5;

  const store = chrome.storage.local;
  const today = (d = new Date()) => d.toLocaleDateString("en-CA"); // YYYY-MM-DD
  const yesterday = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return today(d);
  };

  let pausing = false;
  let pill = null;

  async function load() {
    const { days = {}, lastSeen = 0 } = await store.get(["days", "lastSeen"]);
    return { days, lastSeen };
  }

  async function heartbeat() {
    if (document.visibilityState === "visible") {
      await store.set({ lastSeen: Date.now() });
    }
  }

  async function maybeCountVisit() {
    if (pausing || document.visibilityState !== "visible") return;
    const { days, lastSeen } = await load();
    const now = Date.now();
    const key = today();
    const newDay = today(new Date(lastSeen)) !== key;
    if (!newDay && now - lastSeen < GAP_MS) {
      showPill(days[key] || 1);
      await store.set({ lastSeen: now });
      return;
    }
    const count = (days[key] || 0) + 1;
    days[key] = count;
    // Keep ~60 days of history.
    const keep = Object.keys(days).sort().slice(-60);
    const trimmed = Object.fromEntries(keep.map((k) => [k, days[k]]));
    await store.set({ days: trimmed, lastSeen: now });
    showPause(count, trimmed[yesterday()]);
  }

  function blockKeys(e) {
    e.stopImmediatePropagation();
    e.preventDefault();
  }

  function showPause(count, yesterdayCount) {
    pausing = true;
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .wrap{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;
          background:#111;color:#fafafa;font:16px/1.4 -apple-system,BlinkMacSystemFont,Inter,sans-serif;
          z-index:2147483647}
        .box{text-align:center;padding:24px}
        .n{font-size:96px;font-weight:700;letter-spacing:-2px;line-height:1}
        .label{font-size:22px;margin-top:12px}
        .sub{margin-top:18px;color:#a3a3a3;font-size:15px}
        .count{margin-top:28px;color:#737373;font-size:14px}
      </style>
      <div class="wrap" role="dialog" aria-label="LinkedIn visit count">
        <div class="box">
          <div class="n">#${count}</div>
          <div class="label">LinkedIn visit today</div>
          <div class="sub">${
            yesterdayCount ? `Yesterday: ${yesterdayCount}. ` : ""
          }What are you here to do?</div>
          <div class="count">Opening in <span id="s">${PAUSE_SECONDS}</span>s</div>
        </div>
      </div>`;
    (document.body || document.documentElement).appendChild(host);
    window.addEventListener("keydown", blockKeys, true);
    window.addEventListener("wheel", blockKeys, { capture: true, passive: false });

    let left = PAUSE_SECONDS;
    const tick = setInterval(() => {
      left -= 1;
      const s = root.getElementById("s");
      if (s) s.textContent = String(left);
      if (left <= 0) {
        clearInterval(tick);
        host.remove();
        window.removeEventListener("keydown", blockKeys, true);
        window.removeEventListener("wheel", blockKeys, { capture: true });
        pausing = false;
        showPill(count);
      }
    }, 1000);
  }

  // Small corner reminder that stays after the pause.
  function showPill(count) {
    const text = `LinkedIn visit #${count} today`;
    if (pill && pill.isConnected) {
      pill.textContent = text;
      return;
    }
    pill = document.createElement("div");
    pill.textContent = text;
    pill.style.cssText = [
      "position:fixed",
      "bottom:12px",
      "left:12px",
      "z-index:2147483646",
      "background:#111",
      "color:#fafafa",
      "font:12px/1 -apple-system,BlinkMacSystemFont,Inter,sans-serif",
      "padding:6px 10px",
      "border-radius:999px",
      "opacity:.85",
      "pointer-events:none",
    ].join(";");
    (document.body || document.documentElement).appendChild(pill);
  }

  maybeCountVisit();
  setInterval(heartbeat, HEARTBEAT_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") maybeCountVisit();
    else heartbeat();
  });
  window.addEventListener("pagehide", heartbeat);
})();
