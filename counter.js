// Visit Counter (LinkedIn, X and Gmail)
// Each site keeps its own count. A "visit" starts when a page on the site
// opens (or one of its tabs comes back into view) after 10+ minutes with no
// tab of that site visible. Each visit shows
// a full-screen gate: today's count on a green/yellow/red gauge, and a box
// where you must type why you're here. Continue unlocks after 5 seconds AND a
// reason. Counts and reasons reset at local midnight, kept per day in
// chrome.storage.local.

(() => {
  const GAP_MS = 10 * 60 * 1000; // away this long = a new visit
  const HEARTBEAT_MS = 30 * 1000; // how often a visible tab says "still here"
  const PAUSE_SECONDS = 5;
  const MIN_REASON = 8; // characters
  const GAUGE_MAX = 9;
  const KEEP_DAYS = 60;

  const host = location.hostname;
  const SITE = /(^|\.)linkedin\.com$/.test(host)
    ? { id: "linkedin", name: "LinkedIn" }
    : host === "mail.google.com"
      ? { id: "gmail", name: "Gmail" }
      : { id: "x", name: "X" }; // x.com, twitter.com

  // Storage keys are prefixed per site ("x.days"). LinkedIn falls back to the
  // unprefixed keys written before X was added, so its history carries over.
  const raw = chrome.storage.local;
  const store = {
    async get(keys) {
      const legacy = SITE.id === "linkedin" ? keys : [];
      const r = await raw.get([...keys.map((k) => `${SITE.id}.${k}`), ...legacy]);
      const out = {};
      for (const k of keys) {
        const v = r[`${SITE.id}.${k}`];
        if (v !== undefined) out[k] = v;
        else if (SITE.id === "linkedin" && r[k] !== undefined) out[k] = r[k];
      }
      return out;
    },
    async set(obj) {
      await raw.set(
        Object.fromEntries(
          Object.entries(obj).map(([k, v]) => [`${SITE.id}.${k}`, v]),
        ),
      );
    },
  };
  const today = (d = new Date()) => d.toLocaleDateString("en-CA"); // YYYY-MM-DD
  const yesterday = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return today(d);
  };

  // 1-3 green, 4-6 yellow, 7+ red
  const zone = (n) =>
    n <= 3
      ? { name: "green", color: "#22c55e" }
      : n <= 6
        ? { name: "yellow", color: "#eab308" }
        : { name: "red", color: "#ef4444" };

  let pausing = false;
  let pill = null;

  const escape = (s) =>
    s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  const trim = (obj) => {
    const keep = Object.keys(obj).sort().slice(-KEEP_DAYS);
    return Object.fromEntries(keep.map((k) => [k, obj[k]]));
  };

  async function load() {
    const { days = {}, reasons = {}, lastSeen = 0, pending = null } =
      await store.get(["days", "reasons", "lastSeen", "pending"]);
    return { days, reasons, lastSeen, pending };
  }

  async function heartbeat() {
    if (document.visibilityState === "visible" && !pausing) {
      await store.set({ lastSeen: Date.now() });
    }
  }

  async function maybeCountVisit() {
    if (pausing || document.visibilityState !== "visible") return;
    const { days, reasons, lastSeen, pending } = await load();
    const now = Date.now();
    const key = today();
    // A visit whose reason was never given (tab reloaded or closed at the
    // gate) asks again instead of letting the reload skip it.
    if (pending && pending.date === key) {
      showGate(pending.visit, days[yesterday()], reasons[key] || []);
      return;
    }
    const newDay = today(new Date(lastSeen)) !== key;
    if (!newDay && now - lastSeen < GAP_MS) {
      const list = reasons[key] || [];
      showPill(days[key] || 1, list.length ? list[list.length - 1].reason : "");
      await store.set({ lastSeen: now });
      return;
    }
    const count = (days[key] || 0) + 1;
    days[key] = count;
    await store.set({
      days: trim(days),
      lastSeen: now,
      pending: { date: key, visit: count },
    });
    showGate(count, days[yesterday()], reasons[key] || []);
  }

  async function saveReason(count, reason) {
    const { reasons } = await load();
    const key = today();
    (reasons[key] = reasons[key] || []).push({
      visit: count,
      at: new Date().toISOString(),
      reason,
    });
    await store.set({
      reasons: trim(reasons),
      lastSeen: Date.now(),
      pending: null,
    });
  }

  function gaugeHtml(count) {
    let cells = "";
    for (let i = 1; i <= GAUGE_MAX; i++) {
      const z = zone(i);
      const on = i <= count;
      cells += `<span class="cell" style="background:${
        on ? z.color : "transparent"
      };border-color:${z.color}"></span>`;
    }
    return cells;
  }

  function showGate(count, yesterdayCount, earlier) {
    pausing = true;
    const z = zone(count);
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    const earlierHtml = earlier.length
      ? `<div class="earlier"><div class="eh">Earlier today</div>${earlier
          .slice(-4)
          .map((r) => `<div>#${r.visit} &middot; ${escape(r.reason)}</div>`)
          .join("")}</div>`
      : "";
    root.innerHTML = `
      <style>
        *{box-sizing:border-box}
        .wrap{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;
          background:#111;color:#fafafa;font:16px/1.4 -apple-system,BlinkMacSystemFont,Inter,sans-serif}
        .box{width:min(440px,calc(100vw - 32px));text-align:center}
        .n{font-size:88px;font-weight:700;letter-spacing:-2px;line-height:1;color:${z.color}}
        .label{font-size:20px;margin-top:10px}
        .gauge{display:flex;gap:6px;justify-content:center;margin-top:20px}
        .cell{width:28px;height:10px;border-radius:3px;border:1px solid}
        .scale{display:flex;justify-content:space-between;width:282px;margin:6px auto 0;
          font-size:11px;color:#737373}
        .sub{margin-top:14px;color:#a3a3a3;font-size:14px}
        input{width:100%;margin-top:26px;padding:12px 14px;font:inherit;color:#fafafa;
          background:#1c1c1c;border:1px solid #404040;border-radius:8px;outline:none}
        input:focus{border-color:#a3a3a3}
        button{margin-top:12px;width:100%;padding:11px;font:inherit;font-weight:600;border:0;
          border-radius:8px;background:#fafafa;color:#111;cursor:pointer}
        button:disabled{background:#262626;color:#737373;cursor:not-allowed}
        .earlier{margin-top:24px;text-align:left;font-size:13px;color:#a3a3a3}
        .eh{color:#737373;font-size:11px;text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px}
      </style>
      <div class="wrap" role="dialog" aria-label="${SITE.name} visit check">
        <div class="box">
          <div class="n">#${count}</div>
          <div class="label">${SITE.name} visit today</div>
          <div class="gauge" aria-label="${count} of ${GAUGE_MAX}">${gaugeHtml(count)}</div>
          <div class="scale"><span>1</span><span>${
            count > GAUGE_MAX ? `past ${GAUGE_MAX}` : GAUGE_MAX
          }</span></div>
          ${yesterdayCount ? `<div class="sub">Yesterday: ${yesterdayCount}</div>` : ""}
          <input id="why" type="text" maxlength="200" autocomplete="off"
            placeholder="Why are you on ${SITE.name} right now?" aria-label="Why are you on ${SITE.name} right now?" />
          <button id="go" disabled>Wait ${PAUSE_SECONDS}s</button>
          ${earlierHtml}
        </div>
      </div>`;
    (document.body || document.documentElement).appendChild(host);

    const input = root.getElementById("why");
    const go = root.getElementById("go");
    let left = PAUSE_SECONDS;

    const ours = (e) => e.composedPath().includes(host);
    const block = (e) => {
      if (ours(e)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    const keepFocus = (e) => {
      if (!ours(e)) setTimeout(() => input.focus(), 0);
    };
    const events = ["keydown", "keypress", "keyup", "wheel", "touchmove"];
    events.forEach((t) =>
      window.addEventListener(t, block, { capture: true, passive: false }),
    );
    window.addEventListener("focusin", keepFocus, true);

    const reason = () => input.value.trim();
    const refresh = () => {
      if (left > 0) {
        go.disabled = true;
        go.textContent = `Wait ${left}s`;
      } else if (reason().length < MIN_REASON) {
        go.disabled = true;
        go.textContent = "Say why to continue";
      } else {
        go.disabled = false;
        go.textContent = "Continue";
      }
    };

    const finish = async () => {
      if (go.disabled) return;
      const r = reason();
      events.forEach((t) =>
        window.removeEventListener(t, block, { capture: true }),
      );
      window.removeEventListener("focusin", keepFocus, true);
      host.remove();
      pausing = false;
      await saveReason(count, r);
      showPill(count, r);
    };

    input.addEventListener("input", refresh);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish();
    });
    go.addEventListener("click", finish);

    const tick = setInterval(() => {
      left -= 1;
      refresh();
      if (left <= 0) clearInterval(tick);
    }, 1000);

    input.focus();
    // The site can grab focus while it loads; take it back.
    setTimeout(() => input.focus(), 300);
    setTimeout(() => input.focus(), 1200);
  }

  // Small corner reminder that stays after the gate.
  function showPill(count, reason) {
    const z = zone(count);
    const text = `${SITE.name} visit #${count} today${reason ? ` · ${reason}` : ""}`;
    if (!pill || !pill.isConnected) {
      pill = document.createElement("div");
      (document.body || document.documentElement).appendChild(pill);
    }
    pill.textContent = text;
    pill.style.cssText = [
      "position:fixed",
      "bottom:12px",
      "left:12px",
      "z-index:2147483646",
      "max-width:360px",
      "overflow:hidden",
      "text-overflow:ellipsis",
      "white-space:nowrap",
      "background:#111",
      "color:#fafafa",
      `border-left:4px solid ${z.color}`,
      "font:12px/1 -apple-system,BlinkMacSystemFont,Inter,sans-serif",
      "padding:7px 10px",
      "border-radius:6px",
      "opacity:.9",
      "pointer-events:none",
    ].join(";");
  }

  maybeCountVisit();
  setInterval(heartbeat, HEARTBEAT_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") maybeCountVisit();
    else heartbeat();
  });
  window.addEventListener("pagehide", heartbeat);
})();
