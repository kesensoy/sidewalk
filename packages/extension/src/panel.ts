import type { ConnectAnswer, GoResult, SwState, SwToPanel, PanelToSw, TokenAnswer, TokenCheck, VerdictDraft } from "./protocol.js";
import { NO_ACCESS_SAID, badSelectorLine } from "./expect.js";
import { COPIED_LABEL, COPIED_NOTE, COPY_LABEL, SECRET_DOTS, TOKEN_PLACEHOLDER, TOKEN_STORED_DESC, applyChoices, drainPercent, needsText, orderWalks, refusalsFor, needsTokenLine, receiptSay, renderEmpty, renderFirstRun, renderTokenHow, renderTokenNotice, renderVersionNotice, renderWalkParts, renderWalks, restoreFocus, snapshotFocus, syncVerdictButtons, tokenSay, forWalk, inWalk, walkOf, type Choices, type Connecting, type Mending, type PerWalk } from "./render.js";
import { type Area, type Stopped, ASK_TIMEOUT_MS, NATIVE_PERMISSION, armConnect, askHost, askStop, canAskHere, freshRuntime, takeArmed } from "./native.js";
import { noticeHalf } from "./version.js";
import { StoreCheck, updateStatus } from "./store.js";
import { setMarkup } from "./markup.js";
import { DEFAULT_SCALE, DEFAULT_SHOTS, SCALES, UI_KEY, applyScale, nextScale, shotsOf, type Shots, type Ui } from "./settings.js";
import { DEFAULT_PORT, TOKEN_KEY, parseToken } from "./port.js";

const send = <T>(m: PanelToSw): Promise<T> => chrome.runtime.sendMessage(m);
// Everything below is kept by walk, then by item (`render.ts` `PerWalk`): item
// ids are the agent's, and a closed walk's `a` is still on the pane beside the
// open walk's `a`. Which walk a press is about is read off the pressed card's
// place on the pane (`walkOf`), never looked up by item id.
const drafts: PerWalk<string> = new Map();
// What the human has picked but not yet submitted. A repaint rebuilds the DOM,
// so these outlive it and are put back on the fresh cards.
const choices: Choices = { options: new Map() };
// A sequence's ticked steps, until its verdict goes. Same reason as `choices`:
// a repaint must not un-tick a step mid-path.
const ticks: PerWalk<boolean[]> = new Map();
// Items whose Undo has been pressed once and is waiting for the second press.
// Panel-local: an unconfirmed Undo is not a fact the walk should carry.
const confirming = new Map<string, Set<string>>();
const confirmingIn = (walk: string) => { let s = confirming.get(walk); if (!s) { s = new Set(); confirming.set(walk, s); } return s; };
// The long-held warning carries an elapsed time; while a confirm is open the
// pane repaints once a minute so that number does not go stale.
setInterval(() => { if ([...confirming.values()].some(s => s.size)) paint(); }, 60_000);
let state: SwState = { connected: false, walks: [], queued: 0, dead: 0, refused: [] };

// The service worker sleeps after ~30 s idle, which would stall the SSE stream
// under an open pane. A port with a ping on it keeps the worker up for exactly
// as long as the pane is on screen.
const PING_MS = 20_000;
let port: chrome.runtime.Port | null = null;
function connect() {
  try {
    port = chrome.runtime.connect({ name: "walkd-panel" });
    port.onDisconnect.addListener(() => { port = null; });
  } catch {
    port = null;
  }
}
connect();
setInterval(() => {
  if (!port) connect();
  try { port?.postMessage({ t: "panel:ping" }); } catch { port = null; }
}, PING_MS);

// The owner, first hands-on use: "font size too small." The pane's own size is a
// per-viewer preference, not a property of the walk, so it lives in this
// browser's storage and never goes near the daemon.
let scale = DEFAULT_SCALE;
// The owner: "should we make post-answer screenshots a disable-able option in
// settings? … or maybe a 3rd option of 'on issues only'." Read by the worker
// at submit time, so a change lands on the next verdict without a reload.
let shots: Shots = DEFAULT_SHOTS;
const SHOT_BUTTONS: [id: string, value: Shots][] = [["shots-always", "always"], ["shots-issues", "issues"], ["shots-never", "never"]];

function paintScale() {
  applyScale(document, scale);
  document.getElementById("scale")!.textContent = `${scale}%`;
}

/**
 * Nothing is drawn until the pane knows what size to draw itself at.
 *
 * The rung is a per-viewer preference in `chrome.storage.local` and that read is
 * asynchronous, so the document painted at 100 % and then resized a frame later:
 * everything on the pane jumped, on every open, for anybody not on the default.
 * The document starts hidden instead (`booting` on the root, the rule in
 * `panel.css`), and this takes the class off once `paintScale` has run — so the
 * first paint anybody sees is already theirs. Nothing else about the startup
 * moves: the walk's paint, the late replay and `hello` keep their own timing.
 *
 * The cap is the promise that this can never cost somebody their pane. A storage
 * that never answers, or a read that throws on the way, leaves the pane at the
 * default rung rather than blank — longer than the read takes, far shorter than
 * a blank pane is worth noticing.
 */
const BOOT_CAP_MS = 150;
let bootTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(show, BOOT_CAP_MS);
function show() {
  clearTimeout(bootTimer);
  bootTimer = undefined;
  document.documentElement.classList.remove("booting");
}

function paintShots() {
  for (const [id, value] of SHOT_BUTTONS) document.getElementById(id)?.classList.toggle("on", shots === value);
}

/** Both preferences go in one object, so saving either does not forget the other. */
function saveUi() {
  // Not being able to remember it is not a reason to refuse to do it.
  try { void chrome.storage.local.set({ [UI_KEY]: { scale, shots } satisfies Ui }).catch(() => {}); } catch { /* the setting still changed for this session */ }
}

function stepScale(dir: 1 | -1) {
  scale = nextScale(scale, dir);
  paintScale();
  saveUi();
}

function setShots(next: Shots) {
  shots = next;
  paintShots();
  saveUi();
}

/**
 * The daemon's token, the other way in: walkd writes it to a file and an
 * extension cannot read files (audit 2026-10-04, F1), so a person can carry it
 * across by hand. Kept beside the port in `chrome.storage.local`, where the
 * worker reads it; saving it is what makes the worker retarget and try again.
 *
 * **The field never holds the stored token.** It used to be filled once at
 * startup from storage, which put the credential in the DOM for the page's life
 * and — once Connect started storing tokens the panel had not typed — showed
 * whatever had been there at load, which for the owner was nothing. What it
 * shows now is a run of dots as its *placeholder* when the worker says one is
 * stored, so there is no value in the page to read, to leak into a screenshot,
 * or to go stale. Pasting over the dots is what replaces it.
 */
const tokenField = () => document.getElementById("token") as HTMLInputElement | null;

/**
 * Save, as the field stands: dead while there is nothing in it to save.
 *
 * Because the stored token lives in the *placeholder*, the field beside a live
 * Save is empty whenever one is stored — and the owner, 2026-10-20: "i primarily
 * don't want it to look like it's a missing setting". It is also the same rule
 * as the verdict buttons' (`syncVerdictButtons`): a button that cannot do
 * anything says so by being dead, and `saveToken` on an empty field does
 * nothing. Trimmed, because `parseToken` is what would be saved.
 *
 * Every place that changes the field calls this: the `input` listener below
 * (paste, typing, a drop, an autofill), `paintTokenField`, `saveToken` once its
 * check is in, and `openGear`.
 */
function syncTokenSave() {
  const field = tokenField();
  const button = document.getElementById("token-save") as HTMLButtonElement | null;
  if (field && button) button.disabled = !parseToken(field.value);
}

/**
 * How long the gear waits for the worker's answer before it says there was none.
 *
 * The worker's own floor is the 10 s it gives a daemon that accepts a connection
 * and then says nothing (`daemon.ts`), so this is not "the daemon is down" — a
 * port with nothing on it is refused at once and says so. It is the bound on a
 * line that would otherwise read `Checking…` for as long as the pane is open.
 */
const TOKEN_CHECK_MS = 5000;
/** The Save that owns the line. A second one takes it; the first one's answer is dropped. */
let checking = 0;
/** What that line last said, so `dropStaleTokenSay` can tell when it has stopped being true. */
let lastSaid: TokenCheck | null = null;

/** The gear's line: one of the five, in its own colour. */
function sayToken(check: TokenCheck, port = state.port ?? DEFAULT_PORT) {
  lastSaid = check;
  const said = document.getElementById("token-said");
  if (!said) return;
  const { text, cls } = tokenSay(check, port);
  said.textContent = text;
  said.className = cls;
  said.hidden = false;
}

/**
 * Take the line away once the pane has outgrown it.
 *
 * A green `Connected.` left standing over a pane that has since been refused —
 * one `walkd token --rotate` is enough — is the same lie as the "Saved" this
 * change went out to end, and the gear opens itself on a refusal, so it would be
 * read. A line is dropped only when the state contradicts it; a refusal stands
 * for as long as the daemon is still refusing.
 */
function dropStaleTokenSay() {
  if (lastSaid === null || lastSaid === "checking") return;
  if (lastSaid === "connected" ? state.connected : !state.connected) return;
  lastSaid = null;
  const said = document.getElementById("token-said");
  if (!said) return;
  said.hidden = true;
  said.textContent = "";
  said.className = "";
}

/**
 * How long the receipt stands. Two sentences is about three seconds of reading,
 * and the first thing a person does after connecting is usually close the gear
 * or press Go on a card that has just appeared — a line vanishing under a click
 * reads as the click having done it, so it goes before they get there.
 */
const RECEIPT_MS = 4000;
let receiptTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Say that walkd has let the pane in, in the place the eye already is.
 *
 * Put into a persistent element rather than a new one: `role="status"` is read
 * out when the contents of a live region change, and an element created with its
 * text in it is not reliably announced. Same reason `#said` is in the page.
 */
function sayReceipt(how: "host" | "paste") {
  const el = document.getElementById("receipt");
  if (!el) return;
  const { word, text } = receiptSay(how);
  const b = document.createElement("b");
  b.textContent = word;
  el.replaceChildren(b, document.createTextNode(` ${text}`));
  el.hidden = false;
  clearTimeout(receiptTimer);
  receiptTimer = setTimeout(hideReceipt, RECEIPT_MS);
}

/** Take it away: at four seconds, or the moment the daemon refuses the pane again. */
function hideReceipt() {
  clearTimeout(receiptTimer);
  receiptTimer = undefined;
  const el = document.getElementById("receipt");
  if (!el) return;
  el.hidden = true;
  el.replaceChildren();
}

/**
 * The third door: a token the worker fetched with nobody pressing anything.
 *
 * `sw:connected` is the worker saying it went to walkd's host by itself and the
 * daemon let the pane in on what came back (`sw.ts` `sayAdopted`). It is not an
 * answer to anything this pane asked, so there is nothing to paint — only the
 * receipt, and that waits for the paint that carries the state behind it: a
 * `paint()` reading `needsToken` calls `hideReceipt`, and would take this away
 * in the same breath as putting it up. The same ordering `paintConnect` keeps,
 * for the same reason.
 *
 * Spent on the first paint after it either way, so one adoption is one receipt:
 * a daemon that went away between the worker's refresh and this message leaves
 * nothing behind to be handed to the paste that connects later.
 */
let adopted: "host" | undefined;

/** Is the pane in, as the last state the worker sent says? */
const paneIsIn = () => state.connected && state.needsToken !== true;

function sayAdopted() {
  const how = adopted;
  adopted = undefined;
  if (how && paneIsIn()) sayReceipt(how);
}

/**
 * What came of the last Go, when no card can say it.
 *
 * A page the check could not be run on files no verdict — silence is not a
 * failed expectation — and a selector the browser refuses used to look exactly
 * like it. Both now come back from the worker, and this is the one line that
 * reports them (found in review). `null` takes the line away, which is
 * what the next press does before it asks.
 */
function sayGo(r: GoResult | null) {
  const said = document.getElementById("said");
  if (!said) return;
  const text = r?.noAccess ? NO_ACCESS_SAID : r?.badSelector ? badSelectorLine(r.badSelector) : "";
  said.textContent = text;
  said.hidden = !text;
}

/**
 * Save the token, and say what the daemon made of it.
 *
 * The owner, 2026-10-06: "i had copied something else and noticed when i saved my
 * wrong token it just says saved in green like no actual connection check /
 * rejection". Writing a credential to storage is not evidence that it is the
 * right one, and green said it was. So the store stands — the worker reads
 * storage and retargets on the change, which is still what makes the connection
 * happen — and the gear waits for the worker's answer about that port with that
 * token before it says anything in green.
 *
 * An empty Save does nothing: there is no token to check, and the status line
 * already says the daemon wants one. The button is dead while the field is empty
 * (`syncTokenSave`), so that is Enter or a blur on an empty field, and the guard
 * below is what makes it a no-op.
 */
async function saveToken() {
  const field = tokenField();
  if (!field) return;
  const token = parseToken(field.value);
  field.value = token;                                 // a field of spaces is now an empty one
  syncTokenSave();
  if (!token) return;
  const mine = ++checking;
  const button = document.getElementById("token-save") as HTMLButtonElement | null;
  if (button) button.disabled = true;
  sayToken("checking");
  // Not being able to remember it is not a reason to refuse to do it: the
  // worker reads storage, so a refused write is a token that does not land —
  // and the check below is what says so, in the daemon's own words.
  try { await chrome.storage.local.set({ [TOKEN_KEY]: token }); } catch { /* the answer below is still the daemon's */ }
  const answer = await askAboutToken();
  if (mine !== checking) return;                       // a later Save owns the line now
  sayToken(answer.check, answer.port);
  // The same receipt as the host door, because it is the same event: walkd has
  // let the pane in. The gear's own line stays too — that one is the verdict on
  // this paste, and it is what the person was waiting on.
  if (answer.check === "connected") {
    // The token has done its job and leaves the page: the field goes back to
    // dots, which is the broadcast's answer a moment later anyway, and nothing
    // of the credential is left in the DOM to be read or photographed.
    field.value = "";
    field.placeholder = SECRET_DOTS;
    field.dataset.stored = "1";
    field.setAttribute("aria-describedby", "token-stored");
    sayReceipt("paste");
  }
  // A refused token is a paste that has to happen again, so the field is where
  // the hand already is, with the wrong one selected for the next paste to replace.
  if (answer.check === "refused") { field.focus(); field.select(); }
  // The check is over, so Save follows the field again rather than the check: a
  // connected answer emptied it, which leaves Save dead; a refused one left the
  // wrong token in it to be pasted over, which leaves Save a button.
  syncTokenSave();
}

/**
 * The worker's answer for the token now in storage, bounded.
 *
 * The pane decides nothing about the token itself — it cannot: only the worker
 * talks to the daemon. A worker that does not answer inside the window is not a
 * refusal and must not be painted as one.
 */
function askAboutToken(): Promise<TokenAnswer | { check: "noAnswer"; port: number }> {
  const port = state.port ?? DEFAULT_PORT;
  const none = { check: "noAnswer" as const, port };
  return Promise.race([
    send<TokenAnswer | undefined>({ t: "panel:token" }).then(a => a?.check ? a : none, () => none),
    new Promise<typeof none>(r => setTimeout(() => r(none), TOKEN_CHECK_MS)),
  ]);
}

(async () => {
  try {
    const saved = (await chrome.storage.local.get(UI_KEY))[UI_KEY] as Partial<Ui> | undefined;
    // Only a rung: a stored value off the ladder could paint a pane nobody can
    // read, and the way back would be buttons they cannot see.
    if ((SCALES as readonly number[]).includes(saved?.scale as number)) scale = saved!.scale!;
    shots = shotsOf(saved);
  } catch { /* storage refused: the default is readable */ }
  paintScale();
  paintShots();
  show();                                          // the rung is on: the pane may be looked at now
})();

/**
 * The ledge's drain bars, redrawn on a tick rather than by a repaint.
 *
 * Nothing else on the pane moves between paints, and a repaint four times a
 * second under someone's hand is how a half-typed note or a selection is lost.
 * So the width is the only thing touched here: each bar carries its verdict's
 * `at` in `data-drain`, and the rest is that and the daemon's window.
 *
 * The pane no longer scrolls anywhere on submit. The owner, 2026-09-23, on the
 * Lamppost demo: "the way the thing scrolled me away from where I was was…
 * surprising". The answered card leaves the list for the ledge, so the card
 * under it slides up into its place and the person stays where they were.
 */
const DRAIN_TICK_MS = 250;
function tickDrains() {
  const bars = document.querySelectorAll<HTMLElement>(".ledge .drain[data-drain]");
  if (!bars.length) return;
  const now = Date.now();
  for (const b of bars) {
    const pct = drainPercent(b.dataset.drain, now, state.graceMs);
    if (pct !== null) b.style.width = `${pct}%`;
  }
}
setInterval(tickDrains, DRAIN_TICK_MS);

/**
 * Open the gear, and put the cursor in the token field when that is what was
 * asked for.
 *
 * The gear does not open itself on a refusal any more. Connect is the first door
 * now, and pre-opening the second one left it standing open over the receipt
 * when the press worked. It opens on *Paste the token instead*, which is
 * somebody asking for the field, and after a press that did not work, which is
 * the pane offering the form rather than making them find it. A press that is
 * still going, or one that worked, leaves it exactly as they had it.
 *
 * Every open comes through here, the gear button's own press included, so the
 * state Save opens in is settled in one place.
 */
function openGear(focusField: boolean) {
  document.getElementById("prefs")!.hidden = false;
  syncTokenSave();
  if (!focusField) return;
  const field = tokenField();
  field?.focus();
}

/**
 * What the Connect button is in the middle of, or what came of the last press.
 *
 * Panel-local, like the drafts and the ticks, and for the same reason: the
 * notice is rebuilt from scratch on every repaint, and a broadcast lands every
 * time the worker refreshes. Without this the line a press put up would vanish
 * under the next one.
 */
let connecting: Connecting | undefined;

/**
 * The same two things for the version notice: what a press of its one button is
 * in the middle of, and whether the person has asked for the by-hand path.
 *
 * Panel-local for the reason above, and reset by `paint()` the moment the two
 * halves stop disagreeing — a line about a press is about a notice that is on
 * screen. `byHand` is one-way while it stands: a link that has been pressed has
 * done its job, and nothing on this pane toggles.
 */
let mending: Mending | undefined;
let byHand = false;

/**
 * The browser's own update check, if this browser has one.
 *
 * Chrome's alone: Firefox has never had `runtime.requestUpdateCheck`, and an
 * extension cannot open `about:addons` either — so there the notice is words and
 * no button, and this returns null. Asked of the runtime rather than of the
 * manifest, because the question is what this browser can do.
 *
 * Read by name rather than written out as `chrome.runtime.requestUpdateCheck`,
 * which is the one thing in this file that is a nod to a tool: `web-ext lint`
 * flags that spelling on the Firefox build as an unsupported API, and what it
 * would be flagging is a call this pane never makes there. The detection below
 * is the real guard; the indirection keeps the packager's lint at the warnings
 * the repo already knows about. (`CLAUDE.md`: a Chrome-only API in `panel.ts`
 * gets a note. This is the note.)
 */
const UPDATE_CHECK = "requestUpdateCheck";
function updateCheck(): (() => Promise<unknown>) | null {
  const fn = (chrome.runtime as unknown as Record<string, unknown>)[UPDATE_CHECK];
  return typeof fn === "function" ? fn as () => Promise<unknown> : null;
}
const canUpdatePanel = (): boolean => updateCheck() !== null;

/**
 * The store, asked before *Update the panel* is offered (`store.ts`): once per
 * daemon version for the life of this pane, and a fresh answer repaints.
 */
const storeCheck = new StoreCheck(() => paint());

/**
 * Where the press's one piece of state lives across the reload below:
 * `storage.session` where there is one, so it cannot outlive the browser, and
 * `storage.local` otherwise. The flag carries its own age either way.
 */
function flagArea(): Area {
  const area = (chrome.storage as { session?: chrome.storage.StorageArea }).session ?? chrome.storage.local;
  return { get: k => area.get(k), set: items => area.set(items), remove: k => area.remove(k) };
}

/**
 * Connect, pressed.
 *
 * The permission request is made by the caller, synchronously inside the click
 * handler, and its promise is handed here: both browsers refuse
 * `permissions.request` outside a user action, and Firefox says so in as many
 * words. Everything after it is ordinary async work.
 *
 * Then the awkward fact, measured in the owner's own Chrome on 2026-10-18 on
 * the real store build: the browser gives the new API only to contexts created
 * **after** the grant. `permissions.contains` says true everywhere, and
 * `sendNativeMessage` is still undefined in the worker and in this very page —
 * the one that drew the button — while a side panel closed and opened again has
 * it and reaches the host first time. No delay fixes a context that already
 * exists.
 *
 * So this page makes a context of its own: a hidden frame on an empty page of
 * ours, whose `chrome.runtime` is built from the permissions as they are now,
 * and which this page may call through because the two are same-origin
 * (`native.ts` `freshRuntime`). Nothing is drawn and nothing on the pane moves —
 * no reload, so the drafts, the ticks, the scroll, the gear and the text size
 * all stay where they were. Firefox hands the API to the page that is already
 * open, so it never comes this way at all.
 *
 * Only if that frame comes back without the method is the pane reloaded, which
 * is the honest finish on a browser that behaves differently from the one
 * measured: a note of what the press was about, and the load that follows picks
 * it up.
 */
async function pressConnect(asking: Promise<boolean>) {
  connecting = "asking";
  paint();
  let granted = false;
  try { granted = (await asking) === true; } catch { granted = false; }
  if (!granted) { connecting = "refused"; paint(); offerTheForm(); return; }
  const port = state.port ?? DEFAULT_PORT;
  if (canAskHere()) { paintConnect(await connectThrough(port)); return; }
  const fresh = await freshRuntime(document).catch(() => null);
  if (fresh) {
    // Which half asked is the first thing the field console should say.
    console.warn("sidewalk: this panel is older than the grant; asked walkd's host through a fresh frame");
    // The frame stays until the answer or the timeout: one removed mid-call
    // leaves this await hanging for good (measured).
    try { paintConnect(await connectThrough(port, fresh.runtime)); }
    finally { fresh.drop(); }
    return;
  }
  // Not being able to remember it is not a reason to refuse to reload: the
  // worst a lost flag costs is one more press, on a page that can then ask.
  await armConnect(flagArea(), port).catch(() => {});
  location.reload();
}

/**
 * The worker first, this page second.
 *
 * The worker is where a token is stored, so it is asked first and it is the
 * half that talks to walkd about it. What it cannot always do is reach the host:
 * in Chrome a worker that was running when the permission was granted never
 * gets the API, and it says `noApi` instead of pretending the host is missing.
 * Then the ask happens here instead, through `runtime` — this page's own when it
 * has the method, and a hidden frame's when it does not — and what the host
 * gives goes back to the worker to store by its own rules.
 *
 * The worker is still asked first on the frame path, and that is not waste: a
 * profile whose worker has restarted since the grant has the method there, and
 * then none of the rest of this runs.
 */
async function connectThrough(port: number, runtime = chrome.runtime): Promise<ConnectAnswer | undefined> {
  const first = await send<ConnectAnswer | undefined>({ t: "panel:connect" }).catch(() => undefined);
  if (first && first.end !== "noApi") return first;
  if (first?.reason) console.warn(`sidewalk: the worker cannot reach walkd's host (${first.reason})`);
  const r = await askHost(port, ASK_TIMEOUT_MS, runtime);
  if (!r.ok) {
    console.warn(`sidewalk: this panel could not reach walkd's host either (${r.reason}${r.said ? `: ${r.said}` : ""})`);
    return { end: "noHost", port, reason: r.reason };
  }
  return send<ConnectAnswer | undefined>({ t: "panel:connect", asked: { port: r.port, token: r.token } }).catch(() => undefined);
}

/**
 * The two ends that leave the person a form to fill: open it for them.
 *
 * Called once per press — from the refusal above and from `paintConnect` below,
 * which is every other end — and never from `paint()`, because a repaint must
 * not fight somebody who has closed the gear again. The focus stays on Connect,
 * which may still be the thing that works: a manifest that lands a moment
 * later, or a browser they want to try once more. The `stale` end does not open
 * it, because a paste of the token walkd is already refusing is no way out.
 */
function offerTheForm() {
  if (connecting === "refused" || connecting === "failed") openGear(false);
}

/** The one line a press earns, and the word behind it for whoever is looking. */
function paintConnect(answer: ConnectAnswer | undefined) {
  // The reason never reaches the pane: four of the likeliest mistakes report
  // the same sentence to the browser, so there is one line per end and the word
  // behind it goes to the console.
  if (answer?.reason) console.warn(`sidewalk: Connect ended in ${answer.end} (${answer.reason})`);
  if (!answer) console.warn("sidewalk: the worker did not answer the Connect press");
  // `connected` and `nothingToSay` leave the connection line to speak for
  // itself — in the first it has just turned green, and in the second nothing
  // the press did is worth a line. A worker that never answered is the same
  // dead end as a host that did not.
  connecting = !answer ? "failed" : answer.end === "refusedToken" ? "stale" : answer.end === "noHost" ? "failed" : undefined;
  paint();
  offerTheForm();
  // After the paint, not before it: `connected` here is the daemon's own verdict
  // (`sw.ts` `verdict`), and the state this pane is painting from may not have
  // caught up with it yet — a paint that still reads `needsToken` would take the
  // receipt away in the same breath as putting it up.
  if (answer?.end === "connected") sayReceipt("host");
}

/**
 * *Restart walkd*, pressed, when the daemon is the older half.
 *
 * The same shape as the Connect press, because it is the same channel and the
 * same browser rule: the permission needs the person's own click, so its promise
 * is made in the click handler and handed here, and this page may hold the
 * permission and still have no method to call — so a hidden frame of our own
 * makes the call (`native.ts` `freshRuntime`).
 *
 * One difference at the end: there is no reload path. A reload is how the
 * Connect press finishes on a browser the frame does not work on, and it works
 * because the press leaves a note for the load to pick up; a stop has nothing to
 * leave and nothing to store, so a frame without the method ends on the by-hand
 * words instead — which is where that person needed to be anyway.
 *
 * Stopping is the whole of the remedy from here. The agent's MCP process holds
 * the old walkd and starts a current one on its next call, which is why the
 * button says Restart and the by-hand text still asks for the `/mcp` half: by
 * hand, nothing is watching to start the next one.
 */
async function pressRestart(asking: Promise<boolean>) {
  mending = "asking";
  paint();
  let granted = false;
  try { granted = (await asking) === true; } catch { granted = false; }
  if (!granted) { mending = "refused"; byHand = true; paint(); return; }
  const port = state.port ?? DEFAULT_PORT;
  if (canAskHere()) { paintRestart(await askStop(port)); return; }
  const fresh = await freshRuntime(document).catch(() => null);
  if (!fresh) { paintRestart({ ok: false, reason: "noApi" }); return; }
  console.warn("sidewalk: this panel is older than the grant; asked walkd's host through a fresh frame");
  // The frame stays until the answer or the timeout: one removed mid-call leaves
  // this await hanging for good (measured).
  try { paintRestart(await askStop(port, ASK_TIMEOUT_MS, fresh.runtime)); }
  finally { fresh.drop(); }
}

/**
 * What a stop came to.
 *
 * Nothing is said when it worked: the daemon is going away, and the pane's own
 * no-daemon words are the next thing on screen. When it did not — a host older
 * than this panel, a browser that cannot reach one at all, something else
 * answering on the port — the way that does work goes on screen rather than
 * staying behind a link, and the word behind the line goes to the console.
 */
function paintRestart(r: Stopped) {
  if (!r.ok) console.warn(`sidewalk: walkd was not stopped (${r.reason}${r.said ? `: ${r.said}` : ""})`);
  mending = r.ok ? undefined : "failed";
  if (!r.ok) byHand = true;
  paint();
}

/**
 * *Update the panel*, pressed, when the panel is the older half.
 *
 * `requestUpdateCheck` is the only thing an extension can do about its own
 * version, and it is Chrome's alone. `update_available` means the new build is
 * downloaded and waiting for a restart, which `reload` is — so the pane goes
 * away and comes back current, and nothing of a walk is lost that a reopen
 * would not have lost anyway. The two other answers are not failures and each
 * gets a line: a store with nothing newer yet, which is the ordinary case for a
 * day or two after a release, and a check Chrome is rate-limiting.
 *
 * No permission to ask for, so no promise is handed in: there is nothing here
 * that has to happen inside the gesture.
 */
async function pressUpdate(daemon: string | undefined) {
  // The check the notice made before offering the button already said the new
  // build is downloaded and waiting, and asking again seconds later is how a
  // check gets throttled: so the press goes straight to the restart.
  if (daemon !== undefined && storeCheck.known(daemon) === "available") { chrome.runtime.reload(); return; }
  mending = "asking";
  paint();
  const ask = updateCheck();
  if (!ask) { mending = "failed"; byHand = true; paint(); return; }
  let status: unknown;
  try {
    status = updateStatus(await ask.call(chrome.runtime));
  } catch (e) {
    console.warn("sidewalk: Chrome would not check for an update", e);
  }
  if (status === "update_available") { chrome.runtime.reload(); return; }
  mending = status === "no_update" ? "none" : status === "throttled" ? "throttled" : "failed";
  if (mending === "failed") console.warn(`sidewalk: the update check answered ${String(status)}`);
  paint();
}

/**
 * The second half of a press that needed a reload to get the API.
 *
 * Read once and cleared, and only acted on while it is fresh, so a flag left by
 * a press that never finished cannot make a panel opened tomorrow ask the host
 * out of nowhere.
 */
(async () => {
  const armed = await takeArmed(flagArea()).catch(() => null);
  if (!armed) return;
  connecting = "asking";
  paint();
  paintConnect(await connectThrough(armed.port));
})();


/**
 * The gear's first row while walkd is refusing: the command that prints a token,
 * with its Copy button, directly above the field it feeds. Built once — it never
 * changes — and shown or hidden by `paint()` from the one state that governs it.
 */
setMarkup(document.getElementById("token-how")!, renderTokenHow());
(() => {
  const el = document.getElementById("token-stored");
  if (el) el.textContent = TOKEN_STORED_DESC;
})();

/**
 * The field, as the worker says the token stands: a run of dots for one that is
 * stored and `paste it here` for none, in the placeholder either way, so the
 * page holds no credential. `aria-describedby` points at a hidden sentence
 * rather than at twelve bullets, which is what a screen reader can use.
 */
function paintTokenField() {
  const field = tokenField();
  if (!field) return;
  const stored = state.hasToken === true;
  field.placeholder = stored ? SECRET_DOTS : TOKEN_PLACEHOLDER;
  if (stored) {
    field.dataset.stored = "1";
    field.setAttribute("aria-describedby", "token-stored");
  } else {
    delete field.dataset.stored;
    field.removeAttribute("aria-describedby");
  }
  syncTokenSave();
}

function paint() {
  const focus = snapshotFocus(document);
  dropStaleTokenSay();
  // The command belongs with the field, and only while there is a reason for it:
  // once walkd has let the pane in, nobody needs to be told how to get a token.
  document.getElementById("token-how")!.hidden = !state.needsToken;
  paintTokenField();
  const status = document.getElementById("status")!;
  // Design language v3, §Motion: the line says which daemon, and on which port,
  // in both states; the queued and refused counts follow either one.
  const port = state.port ?? DEFAULT_PORT;
  const counts = `${state.queued ? `, ${state.queued} queued` : ""}${state.dead ? `, ${state.dead} refused` : ""}`;
  // Three states now, not two: connected, looking, and answering-but-refusing.
  // The third is a daemon that is right there and wants its token, which is a
  // different thing to tell somebody than "nothing is answering".
  const where = state.needsToken ? needsTokenLine(port) : `${state.connected ? "Connected to walkd on" : "Looking for walkd on"} ${port}`;
  status.textContent = `${where}${counts}`;
  // A breathing green dot while there is a walk server; grey and still without.
  const dot = document.createElement("span");
  dot.className = `dot${state.connected ? " on" : ""}`;
  status.prepend(dot);
  // The band says the same thing with its lower edge: pass green while the
  // daemon is answering and has let the pane in, the edge grey otherwise.
  document.getElementById("bar")!.classList.toggle("connected", state.connected && !state.needsToken);
  // Which empty. A port no daemon has ever answered on gets the install note;
  // everything else — including a daemon that is down right now — keeps the
  // plain one. Strictly `=== false`: an older worker does not send the field.
  const empty = !state.connected && state.everConnected === false ? renderFirstRun(port) : renderEmpty();
  // `now` and `graceMs` are the ledge's: how much of the free-Undo window each
  // green row has left. Without a `graceMs` — a daemon too old to say — the
  // rows are still there and still free to take back; only the bar is not.
  // Parsed apart from the page and checked before it is live (`markup.ts`),
  // never assigned to innerHTML as a string.
  setMarkup(document.getElementById("walks")!,
    renderWalks(orderWalks(state.walks).map(w => {
      // Each walk's own refusals: item ids are the agent's, and a closed walk's
      // `a` is not the open walk's `a`.
      const r = refusalsFor(w.walk, state.refused ?? []);
      const id = w.walk.id;
      return renderWalkParts(w, { drafts: inWalk(drafts, id), refused: r.items, walkClosed: r.closed, confirming: confirming.get(id) ?? new Set(), ticks: inWalk(ticks, id), now: Date.now(), graceMs: state.graceMs });
    })) || empty);
  // The pane's own version is the manifest's. chrome.runtime.getManifest is
  // WebExtension-standard (Firefox has it), not Chrome-only.
  const mine = chrome.runtime.getManifest().version;
  // Which half is behind, and only while a daemon is answering: a gap is not a
  // disagreement, and the remedy for one is to wait.
  // A patch apart is no notice at all (`version.ts` `patchOnly`).
  const old = state.connected ? noticeHalf(state.daemonVersion, mine) : null;
  // Whatever the version notice's button was saying, and whether its by-hand
  // path had been asked for, is about a notice that is no longer there.
  if (!old) { mending = undefined; byHand = false; }
  // The notice is gone the moment the daemon lets the pane in, and so is
  // whatever the Connect button was saying: a press that worked has the
  // connection line to speak for it, and a press that did not has nothing left
  // to be about.
  //
  // Strictly `=== false`, which is the worker having said so. The pane paints
  // once before any worker has answered — `needsToken` absent — and that paint
  // must not take the line off a press this panel is in the middle of, which is
  // exactly where a reloaded panel starts.
  if (state.needsToken === false) connecting = undefined;
  // A receipt standing over a pane the daemon has gone back to refusing — one
  // `walkd token --rotate` is enough — is the same lie as the "Saved" the gear's
  // check went out to end.
  if (state.needsToken) hideReceipt();
  // When the panel is the one behind, the store is asked before the button is
  // offered, and only while the notice would actually be on screen.
  const canUpdate = canUpdatePanel();
  const ask = updateCheck();
  const store = !state.needsToken && old === "panel" && ask
    ? storeCheck.for(state.daemonVersion!, () => ask.call(chrome.runtime))
    : undefined;
  // The token notice outranks the version one: until the daemon lets the pane
  // in, nothing it might say about versions can be acted on.
  setMarkup(document.getElementById("notice")!, state.needsToken
    ? renderTokenNotice(port, connecting)
    : old
      ? renderVersionNotice(mine, state.daemonVersion!, port, { old, canUpdate, store, mending, byHand })
      : "");
  applyChoices(document, choices);
  syncVerdictButtons(document, drafts, choices);
  restoreFocus(document, focus);
}

/** "Seen" means the human looked at the pane, not that the pane redrew itself. */
function markSeen() {
  for (const w of state.walks) {
    const max = Math.max(0, ...w.items.map(i => i.seq));
    if (max > w.lastSeenSeq) void send({ t: "panel:seen", walk: w.walk.id, seq: max });
  }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") markSeen(); });
window.addEventListener("focus", markSeen);

chrome.runtime.onMessage.addListener((m: SwToPanel) => {
  if (m.t === "sw:state") { state = m.state; paint(); sayAdopted(); return; }
  // The hands-free door. The broadcast that carries the connected state is
  // usually here first — the worker sends it before this — and then the paint it
  // caused is already the one the receipt was waiting for; when it is the other
  // way round, the next paint picks it up.
  if (m.t === "sw:connected") { adopted = m.how; if (paneIsIn()) sayAdopted(); }
});

document.addEventListener("input", e => {
  const t = e.target as HTMLTextAreaElement;
  // However the token got there — pasted, typed, dropped, filled in by the
  // browser — Save is a button from the first character.
  if (t.id === "token") { syncTokenSave(); return; }
  if (!t.dataset.note) return;
  const walk = walkOf(t);
  if (walk === undefined) return;
  forWalk(drafts, walk).set(t.dataset.note, t.value);
  syncVerdictButtons(document, drafts, choices);
});

// Enter or a blur in the token field is a save, so the person never has to find
// the button; the button is there for the ones who look for one.
document.addEventListener("keydown", e => {
  if ((e as KeyboardEvent).key === "Enter" && (e.target as HTMLElement)?.id === "token") { e.preventDefault(); void saveToken(); }
});

document.addEventListener("change", e => {
  const t = e.target as HTMLInputElement;
  if (t.id === "token") { void saveToken(); return; }
  const walk = walkOf(t);
  if (walk === undefined) return;
  if (t.type === "radio" && t.dataset.opt !== undefined) forWalk(choices.options, walk).set(t.dataset.opt, t.value);
  if (t.type === "checkbox" && t.dataset.step !== undefined && t.dataset.for) {
    const mine = forWalk(ticks, walk);
    const arr = mine.get(t.dataset.for) ?? [];
    arr[Number(t.dataset.step)] = t.checked;
    mine.set(t.dataset.for, arr);
  }
  syncVerdictButtons(document, drafts, choices);
});

/** How long the button says Copied before it goes back to being a button. */
const COPIED_MS = 2000;

/**
 * Put a secret on the clipboard, and say so.
 *
 * The value is read out of the worker's copy of the walk — which came off the
 * daemon's stream and lives only in memory — never out of the DOM, which has
 * only the label and a run of dots. Nothing is auto-cleared afterwards:
 * emptying the clipboard means reading it first, which costs the
 * `clipboardRead` permission and a store-listing change for a guess about
 * whether the person is done pasting. The line under the row says what they
 * are now holding instead.
 */
async function copySecret(b: HTMLButtonElement) {
  const id = b.dataset.copy!;
  const n = Number(b.dataset.secret);
  // The walk the row is painted in, then the item in that walk: two walks can
  // both have an `a`, with different secrets behind the same label.
  const walk = walkOf(b);
  const item = state.walks.find(w => w.walk.id === walk)?.items.find(i => i.id === id) as { secrets?: { value?: string }[] } | undefined;
  const value = item?.secrets?.[n]?.value;
  // A daemon that restarted has the labels off disk and no values: the button
  // is there but there is nothing behind it, and a "Copied" that copied
  // nothing is the thing this feature exists to stop.
  if (value === undefined) return;
  if (!(await putOnClipboard(b, value))) return;
  const row = b.closest(".secret");
  if (row && !row.querySelector(".copied-note")) {
    const note = document.createElement("p");
    note.className = "copied-note";
    note.textContent = COPIED_NOTE;
    row.append(note);
  }
}

/** Write `value`, and let the button say so for a moment. False if the clipboard refused. */
async function putOnClipboard(b: HTMLButtonElement, value: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(value); } catch { return false; }
  b.textContent = COPIED_LABEL;
  setTimeout(() => { if (b.isConnected) b.textContent = COPY_LABEL; }, COPIED_MS);
  return true;
}

document.addEventListener("click", async e => {
  const b = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null;
  if (!b) return;
  // First in the handler, and nothing is awaited before it: a permission
  // request outside a user action is refused, and one after an `await` has
  // already left the gesture behind. (The same rule as `firefox.js` §2, which
  // has the sidebar open for exactly this reason.)
  if (b.dataset.connect !== undefined) {
    let asking: Promise<boolean>;
    // A browser with no `chrome.permissions`, or one that refuses the name
    // outright, answers here and not from inside the promise.
    try { asking = Promise.resolve(chrome.permissions.request({ permissions: [NATIVE_PERMISSION] })).then(g => g === true); }
    catch (err) { console.warn("sidewalk: this browser would not be asked for the permission", err); asking = Promise.resolve(false); }
    void pressConnect(asking);
    return;
  }
  // *Restart walkd*: the same permission, asked the same way, and for the same
  // reason it cannot be asked any later than this.
  if (b.dataset.restart !== undefined) {
    let asking: Promise<boolean>;
    try { asking = Promise.resolve(chrome.permissions.request({ permissions: [NATIVE_PERMISSION] })).then(g => g === true); }
    catch (err) { console.warn("sidewalk: this browser would not be asked for the permission", err); asking = Promise.resolve(false); }
    void pressRestart(asking);
    return;
  }
  // *Update the panel*: no permission, so nothing has to happen inside the gesture.
  if (b.dataset.update !== undefined) { void pressUpdate(state.daemonVersion ?? undefined); return; }
  // *Do it by hand instead*: the way through that needs no button, revealed by
  // the person asking for it rather than shown to everybody.
  if (b.dataset.byHand !== undefined) { byHand = true; paint(); return; }
  // *Paste the token instead*: the other door, and the only thing on the pane
  // that asks for the field by name — so it opens the gear and goes there.
  if (b.dataset.paste !== undefined) { openGear(true); return; }
  // Opening goes through `openGear` so that Save opens as the field stands, in
  // the one place that decides it; closing is the same toggle it always was.
  if (b.id === "settings") { const p = document.getElementById("prefs")!; if (p.hidden) openGear(false); else p.hidden = true; return; }
  if (b.id === "token-save") { await saveToken(); return; }
  if (b.id === "scale-down") { stepScale(-1); return; }
  if (b.id === "scale-up") { stepScale(1); return; }
  const shot = SHOT_BUTTONS.find(([id]) => id === b.id);
  if (shot) { setShots(shot[1]); return; }
  // A command in a note: public text, copied from the attribute it is in.
  if (b.dataset.copyText !== undefined) { await putOnClipboard(b, b.dataset.copyText); return; }
  if (b.dataset.copy !== undefined) { await copySecret(b); return; }
  // Which walk: the one the pressed card is painted in. Never the first walk
  // that has an item by this id — a closed walk keeps its cards on the pane, and
  // the walk that replaced it can reuse every id it had.
  const walk = walkOf(b);
  const view = walk === undefined ? undefined : state.walks.find(w => w.walk.id === walk);
  if (walk === undefined || !view) return;
  if (b.dataset.undo) { confirmingIn(walk).add(b.dataset.undo); paint(); return; }
  if (b.dataset.undoCancel) { confirmingIn(walk).delete(b.dataset.undoCancel); paint(); return; }
  // Two ways in, one verdict out: the free Undo (the agent has not read the
  // answer; one click) and the confirmed one (it has; the agent is told to
  // unwind). Which one a card shows is the renderer's call, from `delivered`.
  const taking = b.dataset.undoConfirm ?? b.dataset.undoNow;
  if (taking) {
    const id = taking;
    const taken = [...view.verdicts].reverse().find(v => v.itemId === id && v.kind !== "blocked" && v.kind !== "undo");
    confirmingIn(walk).delete(id);
    // Everything this pane remembers is settled before the worker is told,
    // because telling it paints: `submit` broadcasts while this await is still
    // running, and the repaint reads these maps. Their words, their option and
    // their ticks come back onto the card: a take-back is a correction, not a
    // restart.
    if (taken?.text) forWalk(drafts, walk).set(id, taken.text); else inWalk(drafts, walk).delete(id);
    if (taken?.option) forWalk(choices.options, walk).set(id, taken.option);
    if (taken?.steps) forWalk(ticks, walk).set(id, [...taken.steps]);
    await send({ t: "panel:submit", walk, verdict: { itemId: id, kind: "undo", text: "", option: taken?.option, steps: taken?.steps } });
    return;
  }
  if (b.dataset.go) {
    sayGo(null);                                         // the last press's line is not this press's
    sayGo(await send<GoResult>({ t: "panel:go", walk, itemId: b.dataset.go }));
    return;
  }
  const id = b.dataset.for!;
  const kind = b.dataset.kind as VerdictDraft["kind"];
  const option = inWalk(choices.options, walk).get(id);
  if (kind === "decision" && !option) return;
  // Verbatim but for the trailing newline (the repo's rule); the emptiness test
  // ignores whitespace, so a box of spaces does not pass for a finding.
  const text = (inWalk(drafts, walk).get(id) ?? "").replace(/\n$/, "");
  if (needsText(kind, option) && !text.trim()) return;
  // Cleared before the worker is told, for the same reason as the undo above:
  // the repaint the submit sets off happens during this await. An `ask` leaves
  // the card answerable, so clearing after it left their question sitting in a
  // note box the pane had already forgotten — and Issue looking alive over an
  // empty draft, which is the dead button 0.1.1 went out to end.
  // A sequence's verdict carries one flag per step, in step order, whatever
  // was ticked — a sparse map entry becomes a full list here.
  const item = view.items.find(i => i.id === id);
  const steps = item?.kind === "sequence" ? item.steps.map((_, n) => Boolean(inWalk(ticks, walk).get(id)?.[n])) : undefined;
  inWalk(drafts, walk).delete(id);
  inWalk(choices.options, walk).delete(id);
  // The ticks stay through an Ask: the card stays open, the person is mid-path,
  // and the answer they ask about is the one the ticks are part of.
  if (kind !== "ask") inWalk(ticks, walk).delete(id);
  // Nothing scrolls. An Ask leaves the card open where it is; every other
  // verdict takes it out of the list and onto the ledge, so what was under it
  // slides up into its place and the person is left where they were standing.
  await send({ t: "panel:submit", walk, verdict: { itemId: id, kind, text, option, steps } });
});

send<SwState>({ t: "panel:hello" })
  .then(s => {
    if (!s || !Array.isArray(s.walks)) return;    // the worker answered with an error
    state = s;
    paint();
    sayAdopted();                                  // an adoption that landed while this was in flight
    markSeen();                                    // the pane only loads because the human opened it
  })
  .catch(() => {});
