// Visit Counter (LinkedIn, X and Gmail)
// Each site keeps its own count. A "visit" starts when a page on the site
// opens (or one of its tabs comes back into view) after 10+ minutes with no
// tab of that site visible. Each visit shows
// a full-screen gate: today's count on a green/yellow/red gauge, and a box
// where you must type why you're here. Continue unlocks after the wait (5s, 2.5s for Gmail; see
// gate.js) AND a reason. Counts and reasons reset at local midnight, kept per day in
// chrome.storage.local.

(() => {
  const GAP_MS = 10 * 60 * 1000; // away this long = a new visit
  const HEARTBEAT_MS = 30 * 1000; // how often a visible tab says "still here"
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

  // The gate is an extension page in a frame (gate.html), so typing in it
  // runs in the extension's process and never waits on the site's scripts.
  function showGate(count, yesterdayCount, earlier) {
    pausing = true;
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    const frame = document.createElement("iframe");
    const hash = new URLSearchParams({
      site: SITE.name,
      count: String(count),
      yesterday: String(yesterdayCount || 0),
      earlier: JSON.stringify(
        earlier.slice(-4).map((r) => ({ visit: r.visit, reason: r.reason })),
      ),
    });
    frame.src = `${chrome.runtime.getURL("gate.html")}#${hash}`;
    frame.title = `${SITE.name} visit check`;
    frame.style.cssText =
      "position:fixed;inset:0;width:100%;height:100%;border:0;background:#111;";
    root.appendChild(frame);
    (document.body || document.documentElement).appendChild(host);

    const ours = (e) => e.composedPath().includes(host);
    // Keys typed in the frame never reach the page; these only stop the site
    // from acting on keys or scrolls while focus sits outside the frame.
    const block = (e) => {
      if (ours(e)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    const takeFocus = () => {
      frame.focus();
      frame.contentWindow?.postMessage("visit-gate-focus", "*");
    };
    const keepFocus = (e) => {
      if (!ours(e)) setTimeout(takeFocus, 0);
    };
    const events = ["keydown", "keypress", "keyup", "wheel", "touchmove"];
    events.forEach((t) =>
      window.addEventListener(t, block, { capture: true, passive: false }),
    );
    window.addEventListener("focusin", keepFocus, true);

    const extOrigin = new URL(chrome.runtime.getURL("")).origin;
    const onMessage = async (e) => {
      if (e.source !== frame.contentWindow || e.origin !== extOrigin) return;
      if (e.data?.type !== "visit-gate-done") return;
      const r = String(e.data.reason || "").trim();
      window.removeEventListener("message", onMessage);
      events.forEach((t) =>
        window.removeEventListener(t, block, { capture: true }),
      );
      window.removeEventListener("focusin", keepFocus, true);
      host.remove();
      pausing = false;
      if (!alive()) return;
      await saveReason(count, r);
      showPill(count, r);
    };
    window.addEventListener("message", onMessage);

    frame.addEventListener("load", takeFocus);
    // The site can grab focus while it loads; take it back.
    setTimeout(takeFocus, 300);
    setTimeout(takeFocus, 1200);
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

  // After the extension is reloaded or updated, scripts left in open tabs
  // lose chrome.* ("Extension context invalidated"). Stop quietly instead of
  // throwing every heartbeat; the tab picks up the new script on refresh.
  const alive = () => Boolean(chrome.runtime?.id);
  let beat = null;
  const stop = () => {
    clearInterval(beat);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", safe(heartbeat));
  };
  const safeFns = new Map();
  function safe(fn) {
    if (!safeFns.has(fn)) {
      safeFns.set(fn, () => {
        if (!alive()) return stop();
        fn().catch((e) => {
          if (!alive()) stop();
          else throw e;
        });
      });
    }
    return safeFns.get(fn);
  }
  function onVisibility() {
    safe(document.visibilityState === "visible" ? maybeCountVisit : heartbeat)();
  }

  safe(maybeCountVisit)();
  beat = setInterval(safe(heartbeat), HEARTBEAT_MS);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", safe(heartbeat));
})();
