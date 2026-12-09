import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Item, Verdict } from "sidewalk-walkd/schema";
import type { PanelToSw, SwState, SwToPanel, WalkView } from "./protocol.js";

/**
 * The pane itself, loaded under a stand-in `chrome`: which walk a press is about.
 *
 * Item ids are the agent's. A walk closed with its card `signin` unanswered
 * stays on the pane, and the next walk can reuse `signin` — which really
 * happened. The pane used to find a press's walk by looking the item id up
 * across every walk in open order, so the press on the new walk's card went to
 * the closed one, the daemon refused it, and the answer was lost without a word.
 */

const sent: PanelToSw[] = [];
let listener: ((m: SwToPanel) => void) | undefined;
let clipboard: string | undefined;

const look = (id: string, secret?: string): Item => ({
  id, seq: 1, kind: "look", owner: "g", title: `T${id}`, url: "http://x/", do: "do", see: "see", pass: "pass", expect: [], addedAt: "",
  ...(secret ? { secrets: [{ label: "Key", value: secret }] } : {}),
} as Item);
const seqItem = (id: string): Item => ({ id, seq: 2, kind: "sequence", owner: "g", title: `S${id}`, url: "http://x/", addedAt: "", steps: [{ do: "a", see: "b" }, { do: "c", see: "d" }], expect: [] } as Item);
const question = (id: string): Item => ({ id, seq: 3, kind: "question", owner: "g", title: `Q${id}`, options: ["A", "B"], addedAt: "" } as Item);
const verdict = (itemId: string, kind: Verdict["kind"], seq: number, text = ""): Verdict =>
  ({ itemId, kind, text, nonce: `n${seq}`, seq, at: new Date().toISOString(), context: { url: "", viewport: [1, 1], console: [], userAgent: "", screenshot: null } });
const view = (id: string, items: Item[], o: { closed?: boolean; verdicts?: Verdict[]; delivered?: number } = {}): WalkView => ({
  walk: { id, project: "p", title: `Walk ${id}`, buildRef: "b", openedAt: "2026-12-01T00:00:00Z", ...(o.closed ? { closedAt: "2026-12-01T01:00:00Z" } : {}), ...(o.delivered !== undefined ? { delivered: o.delivered } : {}) },
  items, verdicts: o.verdicts ?? [], lastSeenSeq: 99,
} as WalkView);
const stateOf = (walks: WalkView[]): SwState => ({ connected: false, walks, queued: 0, dead: 0, refused: [] });

/** What the worker broadcasts; the pane repaints from it. Walks are given in open order, closed ones first. */
const push = (walks: WalkView[]) => listener!({ t: "sw:state", state: stateOf(walks) });
const settle = () => new Promise(r => setTimeout(r, 0));
const inWalk = (walk: string, sel: string) => document.querySelector<HTMLElement>(`[data-walk-id="${walk}"] ${sel}`);
const press = async (walk: string, sel: string) => {
  const b = inWalk(walk, sel) as HTMLButtonElement | null;
  expect(b, `${sel} in ${walk}`).not.toBeNull();
  b!.click();
  await settle(); await settle();
};
const type = (walk: string, item: string, text: string) => {
  const t = inWalk(walk, `textarea[data-note="${item}"]`) as HTMLTextAreaElement;
  t.value = text;
  t.dispatchEvent(new Event("input", { bubbles: true }));
};
const outgoing = (t: PanelToSw["t"]) => sent.filter(m => m.t === t);

beforeAll(async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const html = readFileSync(join(here, "panel.html"), "utf8");
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>")).replace(/<script[^>]*><\/script>/g, "");
  const area = { get: async () => ({}), set: async () => {}, remove: async () => {} };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {} }),
      sendMessage: async (m: PanelToSw) => { sent.push(m); return m.t === "panel:hello" ? stateOf([]) : { ok: true }; },
      onMessage: { addListener: (f: (m: SwToPanel) => void) => { listener = f; } },
      getManifest: () => ({ version: "1.2.2" }),
    },
    storage: { local: area, session: area },
    permissions: { request: async () => false },
  };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (s: string) => { clipboard = s; } } });
  await import("./panel.js");
  await settle();
});

beforeEach(() => { sent.length = 0; clipboard = undefined; });

describe("a press goes to the walk its card is painted in", () => {
  // Walk 1 was closed with `a` unanswered; walk 2 reuses `a`. Open order: 1, then 2.
  const closedFirst = () => [view("w1", [look("a", "one")], { closed: true }), view("w2", [look("a", "two")])];

  it("puts a verdict on the open walk, not the closed one with the same item id", async () => {
    push(closedFirst());
    await press("w2", 'button[data-kind="pass"][data-for="a"]');
    const out = outgoing("panel:submit");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ walk: "w2", verdict: { itemId: "a", kind: "pass" } });
  });

  it("sends a note's words with it, from that walk's draft", async () => {
    push(closedFirst());
    type("w2", "a", "the seam is open");
    await press("w2", 'button[data-kind="issue"][data-for="a"]');
    expect(outgoing("panel:submit")[0]).toMatchObject({ walk: "w2", verdict: { itemId: "a", kind: "issue", text: "the seam is open" } });
  });

  it("sends Go to the open walk", async () => {
    push(closedFirst());
    await press("w2", 'button[data-go="a"]');
    expect(outgoing("panel:go")).toEqual([{ t: "panel:go", walk: "w2", itemId: "a" }]);
  });

  it("copies the secret of the card that was pressed, walk by walk", async () => {
    push(closedFirst());
    await press("w2", 'button[data-copy="a"]');
    expect(clipboard).toBe("two");
    await press("w1", 'button[data-copy="a"]');
    expect(clipboard).toBe("one");
  });

  it("takes back the open walk's answer with the free Undo, and puts its words back on that walk's card only", async () => {
    push([view("w1", [look("a")], { closed: true }), view("w2", [look("a")], { verdicts: [verdict("a", "issue", 5, "wrong button")] })]);
    await press("w2", 'button[data-undo-now="a"]');
    expect(outgoing("panel:submit")).toEqual([{ t: "panel:submit", walk: "w2", verdict: { itemId: "a", kind: "undo", text: "", option: undefined, steps: undefined } }]);
    // The worker's answer: the undo is on walk 2's record.
    push([view("w1", [look("a")], { closed: true }), view("w2", [look("a")], { verdicts: [verdict("a", "issue", 5, "wrong button"), verdict("a", "undo", 6)] })]);
    expect((inWalk("w2", 'textarea[data-note="a"]') as HTMLTextAreaElement).value).toBe("wrong button");
    expect(inWalk("w1", ".draft")).toBeNull();
  });

  it("asks, then takes back, the open walk's read answer with the confirmed Undo", async () => {
    const walks = () => [view("w1", [look("a")], { closed: true }), view("w2", [look("a")], { verdicts: [verdict("a", "pass", 5)], delivered: 5 })];
    push(walks());
    await press("w2", 'button[data-undo="a"]');
    expect(inWalk("w2", 'button[data-undo-confirm="a"]')).not.toBeNull();
    await press("w2", 'button[data-undo-confirm="a"]');
    expect(outgoing("panel:submit")).toEqual([{ t: "panel:submit", walk: "w2", verdict: { itemId: "a", kind: "undo", text: "", option: undefined, steps: undefined } }]);
  });
});

describe("two cards with one id on two walks keep their own state", () => {
  it("drafts", async () => {
    push([view("d1", [look("a")]), view("d2", [look("a")])]);
    type("d1", "a", "only the first walk's words");
    push([view("d1", [look("a")]), view("d2", [look("a")])]);                    // a repaint
    expect((inWalk("d1", 'textarea[data-note="a"]') as HTMLTextAreaElement).value).toBe("only the first walk's words");
    expect((inWalk("d2", 'textarea[data-note="a"]') as HTMLTextAreaElement).value).toBe("");
    expect((inWalk("d1", 'button[data-kind="issue"][data-for="a"]') as HTMLButtonElement).disabled).toBe(false);
    expect((inWalk("d2", 'button[data-kind="issue"][data-for="a"]') as HTMLButtonElement).disabled).toBe(true);
    // Sending one walk's answer does not spend the other walk's draft.
    await press("d2", 'button[data-kind="pass"][data-for="a"]');
    expect(outgoing("panel:submit")[0]).toMatchObject({ walk: "d2", verdict: { itemId: "a", kind: "pass", text: "" } });
    push([view("d1", [look("a")]), view("d2", [look("a")])]);
    expect((inWalk("d1", 'textarea[data-note="a"]') as HTMLTextAreaElement).value).toBe("only the first walk's words");
  });

  it("ticks", async () => {
    push([view("t1", [seqItem("s")]), view("t2", [seqItem("s")])]);
    const box = inWalk("t1", 'input[data-step="0"][data-for="s"]') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    push([view("t1", [seqItem("s")]), view("t2", [seqItem("s")])]);
    expect((inWalk("t1", 'input[data-step="0"][data-for="s"]') as HTMLInputElement).checked).toBe(true);
    expect((inWalk("t2", 'input[data-step="0"][data-for="s"]') as HTMLInputElement).checked).toBe(false);
    await press("t2", 'button[data-kind="pass"][data-for="s"]');
    expect(outgoing("panel:submit")[0]).toMatchObject({ walk: "t2", verdict: { itemId: "s", steps: [false, false] } });
  });

  it("ticks survive an Ask, which leaves the card open", async () => {
    push([view("k1", [seqItem("s")])]);
    const box = inWalk("k1", 'input[data-step="1"][data-for="s"]') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    type("k1", "s", "which button?");
    await press("k1", 'button[data-kind="ask"][data-for="s"]');
    expect(outgoing("panel:submit")[0]).toMatchObject({ walk: "k1", verdict: { itemId: "s", kind: "ask", text: "which button?", steps: [false, true] } });
    // The worker's answer: the ask is on the record, and the card is still open.
    push([view("k1", [seqItem("s")], { verdicts: [verdict("s", "ask", 5, "which button?")] })]);
    expect((inWalk("k1", 'input[data-step="1"][data-for="s"]') as HTMLInputElement).checked).toBe(true);
    // And the verdict after it still carries them.
    await press("k1", 'button[data-kind="pass"][data-for="s"]');
    expect(outgoing("panel:submit")[1]).toMatchObject({ walk: "k1", verdict: { itemId: "s", kind: "pass", steps: [false, true] } });
  });

  it("choices", async () => {
    push([view("c1", [question("q")]), view("c2", [question("q")])]);
    const a = inWalk("c1", 'input[type="radio"][value="A"]') as HTMLInputElement;
    a.checked = true;
    a.dispatchEvent(new Event("change", { bubbles: true }));
    push([view("c1", [question("q")]), view("c2", [question("q")])]);
    const picked = (w: string) => [...document.querySelectorAll<HTMLInputElement>(`[data-walk-id="${w}"] input[type="radio"]`)].find(r => r.checked)?.value;
    expect(picked("c1")).toBe("A");
    expect(picked("c2")).toBeUndefined();
    expect((inWalk("c1", 'button[data-kind="decision"][data-for="q"]') as HTMLButtonElement).disabled).toBe(false);
    expect((inWalk("c2", 'button[data-kind="decision"][data-for="q"]') as HTMLButtonElement).disabled).toBe(true);
    await press("c1", 'button[data-kind="decision"][data-for="q"]');
    expect(outgoing("panel:submit")[0]).toMatchObject({ walk: "c1", verdict: { itemId: "q", kind: "decision", option: "A" } });
  });
});

describe("a walk that closes under a half-typed note", () => {
  it("shows the words on the closed card as text", async () => {
    push([view("n1", [look("a")])]);
    type("n1", "a", "I was halfway through <this>");
    push([view("n1", [look("a")], { closed: true })]);
    expect(inWalk("n1", "textarea")).toBeNull();
    expect(inWalk("n1", '[data-item="a"] p.draft')?.textContent).toBe("I was halfway through <this>");
  });
});

describe("the pane paints one block per walk, and the band says connected with its edge", () => {
  it("puts the open walk's block first and the closed one under it, in #walks", async () => {
    push([view("b1", [look("a")], { closed: true }), view("b2", [look("a")])]);
    const blocks = [...document.querySelectorAll("#walks > .walk")];
    expect(blocks.map(b => b.className)).toEqual(["walk", "walk closed"]);
    expect(blocks.map(b => b.querySelector("header")?.getAttribute("data-walk-id"))).toEqual(["b2", "b1"]);
  });

  it("paints an open walk's ledge in #walks itself, after every block, so it stays pinned past the walk's end", async () => {
    // Sticky only sticks inside its parent, and a bottom-sticky box is only ever
    // pushed up to the foot, never down: inside the walk's block, or between it
    // and the closed walks, the ledge scrolled away with its walk.
    push([view("l1", [look("a")], { closed: true }), view("l2", [look("a"), look("b")], { verdicts: [verdict("b", "pass", 5)] })]);
    const kids = [...document.querySelectorAll("#walks > *")];
    expect(kids.map(k => k.className)).toEqual(["walk", "walk closed", "ledge"]);
    expect(kids[2].getAttribute("data-walk-id")).toBe("l2");
    expect(document.querySelector(".walk .ledge")).toBeNull();
    expect(inWalk("l2", 'button[data-undo-now="b"]')).not.toBeNull();
  });

  it("turns the band's lower edge green only while connected and let in", async () => {
    const bar = document.getElementById("bar")!;
    listener!({ t: "sw:state", state: { ...stateOf([]), connected: true } });
    expect(bar.classList.contains("connected")).toBe(true);
    listener!({ t: "sw:state", state: { ...stateOf([]), connected: true, needsToken: true } });
    expect(bar.classList.contains("connected")).toBe(false);
    listener!({ t: "sw:state", state: stateOf([]) });
    expect(bar.classList.contains("connected")).toBe(false);
  });
});
