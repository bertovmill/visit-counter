// The visit gate, drawn in an extension frame. Chrome runs this frame in the
// extension's own process, so typing here never waits behind the site's
// JavaScript (Gmail loading made the box lag when it lived in the page).
// counter.js passes what to show in the URL hash and gets the reason back by
// postMessage.

(() => {
  // Work tools (Gmail) get half the wait of the feeds (LinkedIn, X).
  const PAUSE_SECONDS = { Gmail: 2.5 };
  const DEFAULT_PAUSE = 5;
  const MIN_REASON = 8; // characters
  const GAUGE_MAX = 9;

  const p = new URLSearchParams(location.hash.slice(1));
  const site = p.get("site") || "this site";
  const count = Number(p.get("count")) || 1;
  const yesterdayCount = Number(p.get("yesterday")) || 0;
  let earlier = [];
  try {
    earlier = JSON.parse(p.get("earlier") || "[]");
  } catch {}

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
  if (earlier.length) {
    for (const r of earlier.slice(-4)) {
      const row = document.createElement("div");
      row.textContent = `#${r.visit} · ${r.reason}`;
      $("earlier").appendChild(row);
    }
    $("earlier").hidden = false;
  }

  const input = $("why");
  const go = $("go");
  const q = `Why are you on ${site} right now?`;
  input.placeholder = q;
  input.setAttribute("aria-label", q);

  let left = PAUSE_SECONDS[site] ?? DEFAULT_PAUSE;
  let done = false;
  const reason = () => input.value.trim();
  const refresh = () => {
    if (left > 0) {
      go.disabled = true;
      go.textContent = `Wait ${Math.ceil(left)}s`;
    } else if (reason().length < MIN_REASON) {
      go.disabled = true;
      go.textContent = "Say why to continue";
    } else {
      go.disabled = false;
      go.textContent = "Continue";
    }
  };
  refresh();

  const finish = () => {
    if (go.disabled || done) return;
    done = true;
    parent.postMessage({ type: "visit-gate-done", reason: reason() }, "*");
  };

  // Quick picks for the routine twice-a-day check.
  for (const b of $("quick").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      input.value = b.textContent;
      refresh();
      finish(); // goes through once the wait is over
      input.focus();
    });
  }

  input.addEventListener("input", refresh);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish();
  });
  go.addEventListener("click", finish);

  const tick = setInterval(() => {
    left -= 0.5;
    refresh();
    if (left <= 0) clearInterval(tick);
  }, 500);

  // The page asks for focus when it takes the frame back from the site.
  window.addEventListener("message", (e) => {
    if (e.source === parent && e.data === "visit-gate-focus") input.focus();
  });
  input.focus();
})();
