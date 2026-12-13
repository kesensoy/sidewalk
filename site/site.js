// The page's script: the strip, the Copy buttons, and the hero's pane. The
// page is complete without it: the strip stays hidden and the five clips
// stack, the commands are plain text, and the pane shows its first paint,
// still.

// 1. The strip: one clip at a time. Only the chosen clip's gif loads (a hidden
//    lazy image is never fetched), and the next one is fetched once the chosen
//    one has decoded, so the arrow key lands on a picture, not a blank.
const strip = document.querySelector(".strip");
if (strip) {
  const tabs = [...strip.querySelectorAll("[role=tab]")];
  const panels = tabs.map(t => document.getElementById(t.getAttribute("aria-controls")));
  const src = panel => {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const s = panel.querySelector("source");
    return dark && s ? s.srcset : panel.querySelector("img").src;
  };
  const show = (i, focus) => {
    tabs.forEach((t, k) => {
      const on = k === i;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      panels[k].hidden = !on;
    });
    if (focus) tabs[i].focus();
    const next = panels[(i + 1) % panels.length];
    panels[i].querySelector("img").decode()
      .then(() => { new Image().src = src(next); })
      .catch(() => {});
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => show(i, false));
    t.addEventListener("keydown", e => {
      const n = tabs.length;
      const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n
        : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + n) % n
        : e.key === "Home" ? 0
        : e.key === "End" ? n - 1 : -1;
      if (to >= 0) { e.preventDefault(); show(to, true); }
    });
  });
  strip.hidden = false;
  show(0, false);
}

// 2. A Copy button beside each command, the way the pane's own command row has
//    one. The hero's is the page's one filled button, and a copy from it tells
//    the pane (the install card's first step).
const addCopy = (pre, row, primary) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = primary ? "btn btn--copy btn--primary" : "btn btn--copy";
  b.textContent = "Copy";
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent.trim());
      b.textContent = "Copied";
      setTimeout(() => { b.textContent = "Copy"; }, 1600);
      row.dispatchEvent(new CustomEvent("sidewalk:copied", { bubbles: true }));
    } catch {
      /* The clipboard refused (an insecure origin, a denied permission); the
         text is still there to select. */
    }
  });
  row.append(b);
};
for (const pre of document.querySelectorAll(".install pre")) {
  const row = document.createElement("div");
  row.className = "command";
  pre.replaceWith(row);
  row.append(pre);
  addCopy(pre, row, false);
}
const heroCmd = document.querySelector(".command[data-copy=primary]");
if (heroCmd) addCopy(heroCmd.querySelector("pre"), heroCmd, true);

// 3. The hero's pane walks this page. It is the side panel's code path in
//    small: one walk, its verdicts kept in order, and the whole of #walks
//    painted from them with render.ts's markup, so pane.css (panel.css, scoped)
//    styles it exactly as it styles the panel. A card is in one place: the list
//    (left to walk), the ledge (answered, the free Undo still open) or the Done
//    shelf (the agent has it).
//
//    What this page cannot truthfully do, and what it does instead:
//    - No daemon and no agent. The agent's read is played: an answer leaves the
//      ledge for the shelf when walkd's default free-Undo window runs out.
//    - Ask: the card waits as it does on a walk, then an answer lands on it
//      that says nobody is there.
//    - The red Undo asks first, with the product's words, then hands the card
//      back. Nothing is told to unwind, because nothing was built.
//    - Go does not open a tab: it outlines the thing on this page, as
//      content.ts outlines it on a live site.
//
//    The page's policy allows no inline style, so a drain bar's width and Go's
//    outline are set through the element's style object, never as markup.
(() => {
  const pane = document.querySelector(".hero .pane");
  const walks = pane && pane.querySelector("#walks");
  if (!walks) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const said = pane.querySelector("[data-walk-said]");
  const again = document.querySelector("[data-walk-again]");

  const WALK = { id: "this-page", title: "The home page", buildRef: "demo", brief: "Two cards about this page. Go outlines the thing to check." };
  const ITEMS = [
    { id: "headline", kind: "look", group: "this page", title: "The headline", url: "https://sidewalk.sh/", target: "hero-h",
      do: "Read the headline.", see: "One sentence that says what sidewalk is.", pass: "You know what it does." },
    { id: "install", kind: "sequence", group: "this page", title: "The install line", url: "https://sidewalk.sh/", target: "hero-cmd",
      steps: [{ do: "Copy the line.", see: "The button says Copied." }, { do: "Paste it in a terminal.", see: "It says what is left to do." }] },
  ];
  // The extension's and the daemon's own numbers and words (render.ts, panel.ts, walkd).
  const GRACE_MS = 10000;          // walkd DEFAULT_GRACE_MS
  const DRAIN_TICK_MS = 250;       // panel.ts
  const LONG_HELD_MS = 10 * 60 * 1000;
  const ANSWER_MS = 4000;          // this page's own: how long the played agent takes
  const NOTE_PLACEHOLDER = "Your words, if you have any";
  const ASKED_LINE = "Asked. Waiting for the agent.";
  const WAITING_DOT = '<span class="dot waiting" aria-hidden="true"></span>';
  const NOTHING_LEFT = "Nothing left on this walk. Anything new lands here on its own.";
  const UNDO_LINE = "Undo this answer? The agent already has it and will be told to unwind; work built on it may change.";
  const LINE_LABEL = { pass: "Pass", "pass-note": "Pass", issue: "Issue", skip: "Skipped" };
  const MARK_KIND = { pass: "pass", "pass-note": "pass", issue: "issue", skip: "skip" };
  const MARK_PATH = {
    pass: '<path d="M3 9.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
    issue: '<path d="M4 4l10 10M14 4L4 14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
    skip: '<path d="M6 4l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  const REPLY = { title: "Nobody is on the other end of this page.", body: "On a walk, the agent's answer lands here, on the card that asked." };
  const needsText = kind => kind === "pass-note" || kind === "issue" || kind === "ask";
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // The pane's state: what the worker and the panel keep between them.
  let seq, verdicts, replies, drafts, ticks, confirming, current, timers;
  const fresh = () => {
    for (const t of timers || []) clearTimeout(t);
    seq = ITEMS.length; verdicts = []; replies = []; drafts = new Map(); ticks = new Map(); confirming = new Set(); current = null; timers = [];
  };
  fresh();

  const lastAnswer = id => [...verdicts].reverse().find(v => v.itemId === id);
  const stateOf = id => { const l = lastAnswer(id); return l && l.kind !== "ask" && l.kind !== "undo" ? "answered" : "new"; };
  const isDone = i => stateOf(i.id) === "answered" && lastAnswer(i.id).read;
  const onLedge = i => stateOf(i.id) === "answered" && !lastAnswer(i.id).read;
  const drainPercent = (at, now) => Math.round(Math.min(1, Math.max(0, (GRACE_MS - (now - at)) / GRACE_MS)) * 1000) / 10;
  const formatElapsed = ms => {
    const m = Math.floor(ms / 60000);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  };

  const gutterMark = (kind, label) => `<span class="mark mark-${kind}"><svg viewBox="0 0 18 18" role="img" aria-label="${esc(label)}">${MARK_PATH[kind]}</svg></span>`;
  const replyBlocks = id => replies.filter(r => r.itemId === id).map(r => `<div class="reply"><h4 aria-level="5">${esc(r.title)}</h4><p class="body">${esc(r.body)}</p></div>`).join("");
  const undoBlock = (id, free, at) => {
    const e = esc(id);
    const by = ` aria-describedby="said-${e}"`;
    if (free) return `<div class="undo"><button type="button" class="free" data-undo-now="${e}"${by}>Undo</button></div>`;
    if (!confirming.has(id)) return `<div class="undo"><button type="button" class="danger" data-undo="${e}"${by}>Undo</button></div>`;
    const age = Date.now() - at;
    const held = age >= LONG_HELD_MS ? `<p class="confirm held">Are you really sure? Automated work built on this answer across the last ${formatElapsed(age)} may be destroyed.</p>` : "";
    return `<p class="confirm">${UNDO_LINE}</p>${held}<div class="undo"><button type="button" class="danger" data-undo-confirm="${e}">Undo</button><button type="button" data-undo-cancel="${e}">Keep</button></div>`;
  };

  const renderItem = (i, place) => {
    const e = esc(i.id);
    const st = stateOf(i.id);
    const last = lastAnswer(i.id);
    if (st === "answered") {
      const shelf = place === "shelf";
      const far = last.steps ? `<span class="far">${last.steps.filter(Boolean).length} of ${last.steps.length} steps</span>` : "";
      const kept = [far, esc(last.text)].filter(Boolean);
      const rest = kept.length ? ` <span class="w">${kept.join(", ")}</span>` : "";
      const word = shelf ? "" : `<b>${LINE_LABEL[last.kind]}</b> `;
      const mark = shelf ? gutterMark(MARK_KIND[last.kind], LINE_LABEL[last.kind]) : "";
      const drain = place === "ledge" ? `<div class="drain" data-drain="${last.at}"></div>` : "";
      const cls = `item answered v-${MARK_KIND[last.kind]}${current === i.id ? " current" : ""}${shelf ? " done" : " on-ledge"}`;
      return `<article class="${cls}" data-item="${e}">${mark}<p class="verdict" id="said-${e}">${word}${esc(i.title)}${rest}</p>${undoBlock(i.id, !last.read, last.at)}${shelf ? replyBlocks(i.id) : ""}${drain}</article>`;
    }
    const askedNow = !!last && last.kind === "ask";
    const replied = askedNow && replies.some(r => r.itemId === i.id && r.seq > last.seq);
    const waiting = askedNow && !replied;
    const cls = `item new${waiting ? " waiting" : ""}${current === i.id ? " current" : ""}`;
    const open = `<article class="${cls}" data-item="${e}"><h3 aria-level="4">${esc(i.title)}</h3><p class="url"><a href="${esc(i.url)}" target="_blank" rel="noreferrer">${esc(i.url)}</a><button type="button" data-go="${e}">Go</button></p>`;
    const note = `<textarea data-note="${e}" spellcheck="false" autocomplete="off" aria-label="${NOTE_PLACEHOLDER}" placeholder="${NOTE_PLACEHOLDER}">${esc(drafts.get(i.id) ?? "")}</textarea>`;
    const asked = replyBlocks(i.id) + (waiting ? `<p class="asked">${WAITING_DOT}${ASKED_LINE}</p>` : "");
    const button = (kind, label) => `<button type="button" data-kind="${kind}" data-for="${e}">${label}</button>`;
    const buttons = `<div class="verdicts">${button("pass", "Pass")}${button("pass-note", "Pass + note")}${button("issue", "Issue")}${button("skip", "Skip")}${button("ask", "Ask")}</div>`;
    if (i.kind === "sequence") {
      const on = ticks.get(i.id) ?? (last && last.kind === "undo" ? last.steps ?? [] : []);
      const steps = i.steps.map((s, n) => `<li class="step"><label><input type="checkbox" data-step="${n}" data-for="${e}"${on[n] ? " checked" : ""}> <span class="do">${esc(s.do)}</span> <span class="see">${esc(s.see)}</span></label></li>`).join("");
      return `${open}<ol class="steps">${steps}</ol>${note}${asked}${buttons}</article>`;
    }
    return `${open}<dl><dt>do</dt><dd>${esc(i.do)}</dd><dt>see</dt><dd>${esc(i.see)}</dd><dt>pass</dt><dd>${esc(i.pass)}</dd></dl>${note}${asked}${buttons}</article>`;
  };

  const renderWalk = () => {
    const w = esc(WALK.id);
    const head = `<header data-walk-id="${w}"><h1 id="walk-h" aria-level="2">${esc(WALK.title)}</h1><div class="meta"><code>${esc(WALK.buildRef)}</code></div><p class="brief">${esc(WALK.brief)}</p></header>`;
    const ledgeItems = ITEMS.filter(onLedge);
    const done = ITEMS.filter(isDone).sort((a, b) => lastAnswer(a.id).seq - lastAnswer(b.id).seq);
    const active = ITEMS.filter(i => stateOf(i.id) === "new");
    const names = [...new Set(active.map(i => i.group))];
    const groups = names.map(g => `<section class="group" data-walk-id="${w}"><h2 aria-level="3">${esc(g)}</h2>${active.filter(i => i.group === g).map(i => renderItem(i, "list")).join("")}</section>`).join("");
    const empty = active.length ? "" : `<p class="empty">${NOTHING_LEFT}</p>`;
    const shelf = done.length ? `<section class="group shelf" data-walk-id="${w}"><h2 aria-level="3">Done<span class="count">${done.length}</span></h2>${done.map(i => renderItem(i, "shelf")).join("")}</section>` : "";
    // Newest on top: the row you just made is the one your eye is looking for.
    const ledge = ledgeItems.length ? `<section class="ledge" data-walk-id="${w}">${[...ledgeItems].sort((a, b) => lastAnswer(b.id).seq - lastAnswer(a.id).seq).map(i => renderItem(i, "ledge")).join("")}</section>` : "";
    // After the block, not in it, as panel.ts's renderWalk paints it.
    return `<div class="walk">${head}${groups}${empty}${shelf}</div>${ledge}`;
  };

  // A button that cannot do anything yet says so by being dead.
  const sync = () => {
    for (const b of walks.querySelectorAll("button[data-kind][data-for]")) b.disabled = needsText(b.dataset.kind) && !(drafts.get(b.dataset.for) ?? "").trim();
  };
  // The drain bars, redrawn on a tick rather than by a repaint.
  const tickDrains = () => {
    const now = Date.now();
    for (const b of walks.querySelectorAll(".ledge .drain[data-drain]")) b.style.width = `${drainPercent(Number(b.dataset.drain), now)}%`;
  };
  setInterval(tickDrains, DRAIN_TICK_MS);

  // A repaint rebuilds every card. Where the cursor was is put back, and so is
  // the focus on a button, so a row leaving the ledge under a keyboard does not
  // drop it.
  const KEYS = ["note", "go", "undoNow", "undo", "undoConfirm", "undoCancel"];
  const attr = k => "data-" + k.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
  const snapshot = () => {
    const el = document.activeElement;
    if (!el || !walks.contains(el)) return null;
    const d = el.dataset;
    if (d.kind && d.for) return { sel: `[data-kind="${d.kind}"][data-for="${d.for}"]` };
    if (d.step && d.for) return { sel: `[data-step="${d.step}"][data-for="${d.for}"]` };
    const k = KEYS.find(x => d[x] !== undefined);
    if (!k) return null;
    const s = { sel: `[${attr(k)}="${d[k]}"]` };
    if (k === "undoNow") s.or = `[data-undo="${d[k]}"]`;
    if (k === "note") { s.start = el.selectionStart ?? 0; s.end = el.selectionEnd ?? 0; }
    return s;
  };
  const restore = s => {
    if (!s) return;
    const el = walks.querySelector(s.sel) || (s.or && walks.querySelector(s.or));
    if (!el || el.disabled) return;
    el.focus({ preventScroll: true });
    if (s.start !== undefined) { try { el.setSelectionRange(s.start, s.end); } catch { /* not a text field any more */ } }
  };
  const paint = focus => {
    const snap = focus ? { sel: focus } : snapshot();
    walks.innerHTML = renderWalk();
    sync();
    tickDrains();
    restore(snap);
    if (again) again.hidden = ITEMS.some(i => stateOf(i.id) === "new");
  };

  // Go, as content.ts does it: the outline lands at once, then breathes out and
  // in three times over eight seconds and is gone. Reduced motion keeps it
  // still for four. The page is scrolled only when the thing is out of sight.
  let unpoint = null;
  const highlight = el => {
    if (unpoint) unpoint();
    const r = el.getBoundingClientRect();
    if (r.top < 8 || r.bottom > innerHeight - 8) el.scrollIntoView({ block: "center", behavior: still.matches ? "auto" : "smooth" });
    const prev = el.style.outline, prevOffset = el.style.outlineOffset;
    el.style.outline = "3px solid #7c3aed";
    el.style.outlineOffset = "3px";
    let a = null, t = 0, over = false;
    const back = () => {
      if (over) return;
      over = true;
      clearTimeout(t);
      el.style.outline = prev; el.style.outlineOffset = prevOffset;
      if (a) { a.onfinish = a.oncancel = null; a.cancel(); }
      if (unpoint === back) unpoint = null;
    };
    unpoint = back;
    if (still.matches || typeof el.animate !== "function") t = setTimeout(back, 4000);
    else {
      const on = "rgba(124,58,237,1)", off = "rgba(124,58,237,0)";
      a = el.animate({ outlineColor: [on, off, on, off, on, off] }, { duration: 8000, easing: "cubic-bezier(.45,0,.55,1)", fill: "forwards" });
      a.onfinish = a.oncancel = back;
    }
    said.textContent = "";
    said.textContent = el.querySelector("pre")?.textContent.trim() ?? el.textContent.trim();
  };

  const later = (ms, fn) => { timers.push(setTimeout(fn, ms)); };

  walks.addEventListener("input", e => {
    const t = e.target;
    if (!t.dataset.note) return;
    drafts.set(t.dataset.note, t.value);
    sync();
  });
  walks.addEventListener("change", e => {
    const t = e.target;
    if (t.type !== "checkbox" || t.dataset.step === undefined) return;
    const arr = ticks.get(t.dataset.for) ?? [];
    arr[Number(t.dataset.step)] = t.checked;
    ticks.set(t.dataset.for, arr);
  });
  walks.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || !walks.contains(b)) return;
    const d = b.dataset;
    if (d.undo) { confirming.add(d.undo); paint(`[data-undo-cancel="${d.undo}"]`); return; }
    if (d.undoCancel) { confirming.delete(d.undoCancel); paint(`[data-undo="${d.undoCancel}"]`); return; }
    const taking = d.undoConfirm ?? d.undoNow;
    if (taking) {
      // Their words and their ticks come back onto the card: a take-back is a
      // correction, not a restart.
      const taken = lastAnswer(taking);
      confirming.delete(taking);
      if (taken.text) drafts.set(taking, taken.text); else drafts.delete(taking);
      if (taken.steps) ticks.set(taking, [...taken.steps]);
      verdicts.push({ itemId: taking, kind: "undo", text: "", steps: taken.steps, seq: ++seq, at: Date.now() });
      paint(`[data-go="${taking}"]`);
      return;
    }
    if (d.go) {
      const item = ITEMS.find(i => i.id === d.go);
      const target = document.getElementById(item.target);
      if (target) highlight(target);
      current = item.id;
      paint(`[data-go="${item.id}"]`);
      return;
    }
    if (!d.kind || !d.for) return;
    const id = d.for, kind = d.kind;
    const item = ITEMS.find(i => i.id === id);
    const text = (drafts.get(id) ?? "").replace(/\n$/, "");
    if (needsText(kind) && !text.trim()) return;
    const steps = item.kind === "sequence" ? item.steps.map((_, n) => Boolean(ticks.get(id)?.[n])) : undefined;
    drafts.delete(id);
    if (kind !== "ask") ticks.delete(id); // as panel.ts does: an Ask leaves the card open, ticks and all
    const v = { itemId: id, kind, text, steps, seq: ++seq, at: Date.now() };
    verdicts.push(v);
    if (kind === "ask") {
      // An asked card is not an answered one: the line goes above the buttons
      // and the buttons stay.
      later(ANSWER_MS, () => { replies.push({ itemId: id, seq: ++seq, title: REPLY.title, body: REPLY.body }); paint(); });
      paint(`[data-note="${id}"]`);
      return;
    }
    later(GRACE_MS, () => { v.read = true; paint(); });
    paint(`[data-undo-now="${id}"]`);
  });

  if (again) again.querySelector("button").addEventListener("click", () => {
    if (unpoint) unpoint();
    fresh();
    paint(`[data-go="${ITEMS[0].id}"]`);
  });

  // The gear: the text size, on the extension's own rungs.
  const SCALES = [80, 90, 100, 110, 125, 150];
  let scale = 100;
  const gear = pane.querySelector("#settings"), prefs = pane.querySelector("#prefs");
  if (gear && prefs) {
    gear.addEventListener("click", () => { prefs.hidden = !prefs.hidden; gear.setAttribute("aria-expanded", String(!prefs.hidden)); });
    const step = dir => {
      scale = SCALES[Math.min(SCALES.length - 1, Math.max(0, SCALES.indexOf(scale) + dir))];
      pane.style.setProperty("--scale", String(scale / 100));
      prefs.querySelector("#scale").textContent = `${scale}%`;
    };
    prefs.querySelector("#scale-down").addEventListener("click", () => step(-1));
    prefs.querySelector("#scale-up").addEventListener("click", () => step(1));
    // Screenshots: the choice shows, as in the panel. Nothing is captured here.
    const shots = [...prefs.querySelectorAll("#shots-always, #shots-issues, #shots-never")];
    for (const b of shots) b.addEventListener("click", () => {
      for (const o of shots) { o.classList.toggle("on", o === b); o.setAttribute("aria-pressed", String(o === b)); }
    });
  }

  // The step ticks itself when the line is really copied: the hero's Copy
  // button, or a selection copied out of the command by hand.
  const cmd = document.getElementById("hero-cmd");
  const copied = () => {
    if (stateOf("install") !== "new") return;
    const arr = ticks.get("install") ?? [];
    arr[0] = true;
    ticks.set("install", arr);
    const box = walks.querySelector('[data-step="0"][data-for="install"]');
    if (box) box.checked = true;
  };
  if (cmd) {
    cmd.addEventListener("sidewalk:copied", copied);
    cmd.addEventListener("copy", () => {
      if (!String(getSelection()).trim()) return;
      copied();
      const b = cmd.querySelector(".btn--copy");
      if (b) { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1600); }
    });
  }

  paint();
})();
