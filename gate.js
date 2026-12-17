// The visit gate, drawn in an extension frame. Chrome runs this frame in the
// extension's own process, so it never waits behind the site's
// JavaScript (Gmail loading made the gate lag when it lived in the page).
// counter.js passes what to show in the URL hash and hears back by
// postMessage when you continue.

(() => {
  // Work tools (Gmail) get a shorter wait than the feeds (LinkedIn, X).
  const PAUSE_SECONDS = { Gmail: 2.5 };
  const DEFAULT_PAUSE = 3;
  const GAUGE_MAX = 9;

  const p = new URLSearchParams(location.hash.slice(1));
  const site = p.get("site") || "this site";
  const count = Number(p.get("count")) || 1;
  const yesterdayCount = Number(p.get("yesterday")) || 0;

  // 1-3 green, 4-6 yellow, 7+ red
  const color = (n) => (n <= 3 ? "#22c55e" : n <= 6 ? "#eab308" : "#ef4444");
  const $ = (id) => document.getElementById(id);

  $("dialog").setAttribute("aria-label", `${site} visit check`);
  $("n").textContent = `#${count}`;
  $("n").style.color = color(count);
  $("label").textContent = `${site} visit today`;
  const gauge = $("gauge");
  gauge.setAttribute("aria-label", `${count} of ${GAUGE_MAX}`);
  for (let i = 1; i <= GAUGE_MAX; i++) {
    const cell = document.createElement("span");
    cell.className = "cell";
    cell.style.borderColor = color(i);
    cell.style.background = i <= count ? color(i) : "transparent";
    gauge.appendChild(cell);
  }
  $("max").textContent = count > GAUGE_MAX ? `past ${GAUGE_MAX}` : GAUGE_MAX;
  if (yesterdayCount) {
    $("yesterday").textContent = `Yesterday: ${yesterdayCount}`;
    $("yesterday").hidden = false;
  }

  const go = $("go");
  let left = PAUSE_SECONDS[site] ?? DEFAULT_PAUSE;
  let done = false;
  const refresh = () => {
    go.disabled = left > 0;
    go.textContent = left > 0 ? `Wait ${Math.ceil(left)}s` : "Continue";
  };
  refresh();

  const finish = () => {
    if (go.disabled || done) return;
    done = true;
    parent.postMessage({ type: "visit-gate-done" }, "*");
  };
  go.addEventListener("click", finish);
  // Enter continues wherever focus sits in the frame.
  window.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.repeat) finish();
  });

  const tick = setInterval(() => {
    left -= 0.5;
    refresh();
    if (left <= 0) {
      clearInterval(tick);
      if (document.hasFocus()) go.focus();
    }
  }, 500);

  // The page asks for focus when it takes the frame back from the site.
  window.addEventListener("message", (e) => {
    if (e.source !== parent || e.data !== "visit-gate-focus") return;
    if (go.disabled) window.focus();
    else go.focus();
  });
})();
