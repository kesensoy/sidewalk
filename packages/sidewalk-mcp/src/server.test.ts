import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs/promises"; import os from "node:os"; import path from "node:path";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { WalkStore, createHttpServer } from "sidewalk-walkd";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DaemonClient } from "./client.js";
import { buildServer } from "./server.js";
import { BLOCKED_NEXT, NOTHING_OPEN, SHOT_OFF, openNext, replyLine, undoNext, waitNext } from "./ask.js";
import { notes, refusals } from "sidewalk-walkd";
import { itemInputSchema } from "sidewalk-walkd/schema";

let server: ReturnType<typeof createHttpServer>; let mcp: Client; let store: WalkStore;
beforeAll(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sidewalk-mcp-srv-"));
  store = new WalkStore(dir); server = createHttpServer(store);
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const client = new DaemonClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, dir);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer(client).connect(a);
  mcp = new Client({ name: "test", version: "0" }); await mcp.connect(b);
});
afterAll(() => new Promise<void>(r => server.close(() => r())));

const text = (r: any) => JSON.parse(r.content[0].text);

describe("sidewalk-mcp tools", () => {
  it("lists the six tools", async () => {
    const names = (await mcp.listTools()).tools.map(t => t.name).sort();
    expect(names).toEqual(["walk_add_items", "walk_close", "walk_open", "walk_read", "walk_wait", "walk_withdraw"]);
  });
  it("hands every client the loop as server instructions, and the card kinds in walk_add_items", async () => {
    // The owner, 2026-09-17: "agents using the MCP also get some info or a skill
    // or something to kind of gain this understanding of how to create a good
    // walk naturally right?" The loop rides the initialize handshake; how to
    // write a card rides the tool that takes one (1.3.0).
    const guide = mcp.getInstructions() ?? "";
    expect(guide).toContain("walk_wait");
    const add = (await mcp.listTools()).tools.find(t => t.name === "walk_add_items")!;
    for (const word of ["sequence", "look", "question", "info", "expect"]) expect(add.description).toContain(word);
  });
  it("advertises the package's own version in the handshake", () => {
    // The pane tells a person when the daemon is another release; the agent's
    // side can only do the same if the initialize handshake carries the real
    // number rather than one typed in by hand.
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(mcp.getServerVersion()?.version).toBe(pkg.version);
  });
  it("introduces itself as sidewalk", () => {
    // The name the handshake carries is the name an agent sees its tools
    // under (mcp__sidewalk__walk_*), and the one the pane's install line
    // adds. walkd is the daemon; this is the entry a person adds.
    expect(mcp.getServerVersion()?.name).toBe("sidewalk");
  });
  it("runs a walk end to end", async () => {
    const w = text(await mcp.callTool({ name: "walk_open", arguments: { project: "p", title: "Walk 11", buildRef: "b" } }));
    expect(w.id).toBe("walk-11");
    const added = text(await mcp.callTool({ name: "walk_add_items", arguments: { walk: "walk-11", items: [
      { id: "a", kind: "look", owner: "gate", title: "a", url: "http://127.0.0.1:9340/", do: "d", see: "s", pass: "p", expect: [] } ] } }));
    expect(added.seqs).toEqual([1]);
    await store.addVerdict("walk-11", { itemId: "a", kind: "issue", text: "hairline", nonce: "nonce-0001",
      context: { url: "http://127.0.0.1:9340/", viewport: [1, 1], console: [], userAgent: "ua" } });
    const waited = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "walk-11", after: 0, timeoutMs: 0 } }));
    expect(waited.verdicts[0].text).toBe("hairline"); expect(waited.cursor).toBe(1);
    const read = text(await mcp.callTool({ name: "walk_read", arguments: { walk: "walk-11" } }));
    expect(read.items).toHaveLength(1);
    const wd = text(await mcp.callTool({ name: "walk_withdraw", arguments: { walk: "walk-11", itemId: "a", reason: "r" } }));
    expect(wd.withdrawReason).toBe("r");
    const closed = text(await mcp.callTool({ name: "walk_close", arguments: { walk: "walk-11", summary: "s" } }));
    expect(closed.closedAt).toBeTruthy();
  });
  it("returns isError with the daemon message on a bad call", async () => {
    const r: any = await mcp.callTool({ name: "walk_read", arguments: { walk: "nope" } });
    expect(r.isError).toBe(true); expect(r.content[0].text).toMatch(/not found/);
  });
});

/**
 * Is anybody watching? The agent cannot see the panel, and nothing can push to
 * it, so a walk written for nobody looks exactly like a walk written for
 * somebody until a verdict arrives — or does not. `viewers` is the one fact that
 * tells the two apart: open `/events` streams, which only a panel holds.
 */
describe("the viewer count the agent is told", () => {
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const open = async (id: string) => text(await mcp.callTool({ name: "walk_open", arguments: { project: "viewers", title: "Viewers", buildRef: "b", id } }));

  it("rides on walk_open, and is 0 when nothing is watching", async () => {
    const w = await open("viewers-none");
    expect(w.viewers).toBe(0);
    // `started` is absent rather than false: this client never spawned a daemon.
    expect(w.started).toBeUndefined();
  });

  it("counts a panel that is holding the stream, and stops counting it when it goes", async () => {
    const stream = await fetch(`${base()}/events`);
    try {
      let w = await open("viewers-one");
      for (let i = 0; i < 100 && w.viewers === 0; i++) { await new Promise(r => setTimeout(r, 10)); w = await open("viewers-one"); }
      expect(w.viewers).toBe(1);
    } finally { await stream.body?.cancel(); }
    let w = await open("viewers-one");
    for (let i = 0; i < 100 && w.viewers !== 0; i++) { await new Promise(r => setTimeout(r, 10)); w = await open("viewers-one"); }
    expect(w.viewers).toBe(0);
  });

  it("rides on an empty walk_wait, which is the call that might mean nobody is there", async () => {
    await open("viewers-wait");
    const empty = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "viewers-wait", after: 0, timeoutMs: 0 } }));
    expect(empty.verdicts).toEqual([]);
    expect(empty.viewers).toBe(0);
  });

  it("says on an empty wait what the pane still holds: cards on the person, asks on the agent", async () => {
    // Walk 16: an hour of empty waits with every card already answered. The
    // list is the daemon's, so the agent cannot misremember a closed card.
    await open("open-wait");
    await store.addItems("open-wait", [
      { id: "a", kind: "look", owner: "gate", title: "a", url: "http://127.0.0.1:9340/", do: "d", see: "s", pass: "p", expect: [] },
      { id: "b", kind: "look", owner: "gate", title: "b", url: "http://127.0.0.1:9340/", do: "d", see: "s", pass: "p", expect: [] },
      { id: "n", kind: "info", owner: "gate", title: "n", body: "b" } ]);
    const ctx = { url: "http://127.0.0.1:9340/", viewport: [1, 1] as [number, number], console: [], userAgent: "ua" };
    await store.addVerdict("open-wait", { itemId: "a", kind: "issue", text: "hairline", nonce: "nonce-0003", context: ctx });
    await store.addVerdict("open-wait", { itemId: "b", kind: "ask", text: "which one?", nonce: "nonce-0004", context: ctx });
    const empty = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "open-wait", after: 2, timeoutMs: 0 } }));
    expect(empty.verdicts).toEqual([]);
    expect(empty.open).toEqual({ cards: [], asks: ["b"] });
    await store.addItems("open-wait", [{ id: "b-reply", kind: "info", owner: "gate", title: "r", body: "this one", supersedes: "b" }]);
    const again = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "open-wait", after: 2, timeoutMs: 0 } }));
    expect(again.open).toEqual({ cards: ["b"], asks: [] });
  });

  it("stays off a wait that carries verdicts: a person has already answered", async () => {
    await open("viewers-answered");
    await store.addItems("viewers-answered", [{ id: "a", kind: "info", owner: "gate", title: "a", body: "b" }]);
    await store.addVerdict("viewers-answered", { itemId: "a", kind: "dismiss", text: "", nonce: "nonce-0002",
      context: { url: "http://127.0.0.1:9340/", viewport: [1, 1], console: [], userAgent: "ua" } });
    const answered = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "viewers-answered", after: 0, timeoutMs: 0 } }));
    expect(answered.verdicts).toHaveLength(1);
    expect(answered.viewers).toBeUndefined();
    expect(answered.open).toBeUndefined();
  });

  it("says on walk_open at 0 what an agent is to do about it, and never asks for the token", async () => {
    // The one moment it matters, in the result, so a client that drops
    // instructions still gets it (1.3.0).
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const said = [
      "Tell the person to open the sidewalk side panel and press Connect.",
      // Pinned to this release, so the command matches the server the agent runs.
      `npx -y sidewalk-walkd@${version} token --copy`,
      "Never ask the person for that value and never print it",
    ];
    const zero = await open("viewers-zero-next");
    expect(zero.viewers).toBe(0);
    for (const s of said) expect(zero.next).toContain(s);
    const stream = await fetch(`${base()}/events`);
    try {
      let w = await open("viewers-one-next");
      for (let i = 0; i < 100 && w.viewers === 0; i++) { await new Promise(r => setTimeout(r, 10)); w = await open("viewers-one-next"); }
      expect(w.viewers).toBe(1);
      for (const s of said) expect(w.next).not.toContain(s);
      expect(w.next).toContain("Nothing can push to you.");
    } finally { await stream.body?.cancel(); }
  });
});

describe("walk_wait bounds", () => {
  it("refuses a timeout past undici's headersTimeout", async () => {
    const tools = (await mcp.listTools()).tools;
    const wait = tools.find(t => t.name === "walk_wait")!;
    expect((wait.inputSchema as any).properties.timeoutMs.maximum).toBe(280000);
    expect(wait.description).toContain("280000");
    const r: any = await mcp.callTool({ name: "walk_wait", arguments: { walk: "walk-11", after: 0, timeoutMs: 280001 } })
      .catch((e: unknown) => ({ isError: true, thrown: String(e) }));
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).toMatch(/280000/);
  });
});

describe("walk_wait screenshot paths", () => {
  it("resolves a shot path from the cached project, not a re-read", async () => {
    const w = text(await mcp.callTool({ name: "walk_open", arguments: { project: "shots-proj", title: "Shots", buildRef: "b", id: "shots" } }));
    await mcp.callTool({ name: "walk_add_items", arguments: { walk: "shots", items: [
      { id: "a", kind: "look", owner: "gate", title: "a", url: "http://127.0.0.1:9340/", do: "d", see: "s", pass: "p", expect: [] } ] } });
    await store.addVerdict("shots", { itemId: "a", kind: "pass", text: "ok", nonce: "n-shot",
      context: { url: "http://127.0.0.1:9340/", viewport: [1, 1], console: [], userAgent: "ua",
        screenshotBase64: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64") } });
    const r = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "shots", after: 0, timeoutMs: 0 } }));
    // shotPath joins with the platform separator, so the tail is built the same
    // way rather than spelled with POSIX slashes: on Windows this is `\`.
    const sep = path.sep === "\\" ? "\\\\" : "/";
    expect(r.verdicts[0].screenshotPath).toMatch(new RegExp(`${sep}shots-proj${sep}shots${sep}shots${sep}000001\\.jpg$`));
    expect((await fs.stat(r.verdicts[0].screenshotPath)).size).toBe(4);
    expect(w.project).toBe("shots-proj");
  });
});

describe("an ask, as the agent receives it", () => {
  // An early agent session answered the person's question in its own chat, and
  // the person never saw it. Nothing in the verdict had said where the answer
  // belonged, and `walk_read` gave it no way to notice the ask again later.
  const ctx = { url: "http://127.0.0.1:9340/", viewport: [1, 1] as [number, number], console: [], userAgent: "ua" };
  const look = (id: string) => ({ id, kind: "look" as const, owner: "gate", title: id, url: "http://127.0.0.1:9340/", do: "d", see: "s", pass: "p", expect: [] });

  it("carries a reply line on the ask and on nothing else", async () => {
    await mcp.callTool({ name: "walk_open", arguments: { project: "asks-proj", title: "Asks", buildRef: "b", id: "asks" } });
    await mcp.callTool({ name: "walk_add_items", arguments: { walk: "asks", items: [look("a"), look("b")] } });
    await store.addVerdict("asks", { itemId: "a", kind: "ask", text: "which build is this?", nonce: "n-ask-1", context: ctx });
    await store.addVerdict("asks", { itemId: "b", kind: "pass", text: "ok", nonce: "n-ask-2", context: ctx });
    const waited = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "asks", after: 0, timeoutMs: 0 } }));
    expect(waited.verdicts[0].reply).toBe("Answer in the pane: add an info or question item on this walk, in the same group as a, with supersedes set to a. That is what marks the ask answered. The person is reading the pane, not your chat. Reply only when you have the answer; if the ask can be read two ways, make it a question whose options are the readings.");
    expect("reply" in waited.verdicts[1]).toBe(false);
    const read = text(await mcp.callTool({ name: "walk_read", arguments: { walk: "asks" } }));
    expect(read.verdicts[0].reply).toContain("Answer in the pane");
    expect("reply" in read.verdicts[1]).toBe(false);
    // And no `ask: false` beside `kind: "ask"` anywhere on the way out.
    for (const v of read.verdicts) expect("ask" in v).toBe(false);
  });

  it("stays on walk_read's openAsks until an item supersedes it", async () => {
    await mcp.callTool({ name: "walk_open", arguments: { project: "asks-proj", title: "Open asks", buildRef: "b", id: "open-asks" } });
    await mcp.callTool({ name: "walk_add_items", arguments: { walk: "open-asks", items: [look("q"), look("other")] } });
    expect(text(await mcp.callTool({ name: "walk_read", arguments: { walk: "open-asks" } })).openAsks).toEqual([]);
    await store.addVerdict("open-asks", { itemId: "other", kind: "pass", text: "ok", nonce: "n-oa-1", context: ctx });
    await store.addVerdict("open-asks", { itemId: "q", kind: "ask", text: "is this the operator key or the licence key?", nonce: "n-oa-2", context: ctx });
    expect(text(await mcp.callTool({ name: "walk_read", arguments: { walk: "open-asks" } })).openAsks)
      .toEqual([{ item: "q", seq: 2, text: "is this the operator key or the licence key?" }]);
    await mcp.callTool({ name: "walk_add_items", arguments: { walk: "open-asks", items: [
      { id: "q-answer", kind: "info", owner: "gate", title: "The operator key", body: "The operator key. The licence key is the other one.", supersedes: "q" } ] } });
    expect(text(await mcp.callTool({ name: "walk_read", arguments: { walk: "open-asks" } })).openAsks).toEqual([]);
  });
});

/**
 * 1.3.0: each rule lives where the mistake happens. Claude Code cuts server
 * instructions at 4,096 characters (2,048 before v2.1.296), and 1.2.2's were
 * 9,020; these hold the budgets so a sentence goes in only when one comes out.
 */
describe("the budget", () => {
  const descriptions = async () => Object.fromEntries((await mcp.listTools()).tools.map(t => [t.name, t]));

  it("keeps the instructions inside 2,048, and their first paragraph inside 512", () => {
    const guide = mcp.getInstructions() ?? "";
    expect(guide.length).toBeLessThanOrEqual(2048);
    expect(guide.split("\n\n")[0].length).toBeLessThanOrEqual(512);
    expect(guide).toContain("walk-author");
  });

  it("keeps walk_add_items inside 3,000 and its schema inside 16,384, and every other description inside 1,000", async () => {
    const tools = await descriptions();
    expect(tools.walk_add_items.description!.length).toBeLessThanOrEqual(3000);
    expect(tools.walk_add_items.description!.length + JSON.stringify(tools.walk_add_items.inputSchema).length).toBeLessThanOrEqual(16384);
    for (const [name, t] of Object.entries(tools)) if (name !== "walk_add_items") expect(t.description!.length, name).toBeLessThanOrEqual(1000);
  });

  it("points nowhere at the server instructions, which a client may cut", async () => {
    const tools = await descriptions();
    const all = [mcp.getInstructions() ?? "", ...Object.values(tools).map(t => t.description ?? ""),
      openNext({ viewers: 0, started: true, version: "1.0.0" }), waitNext({ viewers: 0, open: { cards: [], asks: ["a"] }, version: "1.0.0" })!,
      NOTHING_OPEN, replyLine("a"), BLOCKED_NEXT, SHOT_OFF, undoNext("a", 1)];
    for (const s of all) expect(s).not.toMatch(/server instructions/i);
  });

  it("gives an example in walk_add_items that the schema takes and the lint leaves alone", async () => {
    const add = (await descriptions()).walk_add_items.description!;
    const ex = JSON.parse(add.split("Example:\n")[1]);
    expect(ex.items.length).toBeGreaterThan(0);
    for (const i of ex.items) {
      const item = itemInputSchema.parse(i);
      expect([...refusals(item), ...notes(item)], i.id).toEqual([]);
    }
  });
});

describe("refusals and notes on walk_add_items", () => {
  it("refuses a step that opens another page, adds nothing, and spends no seq", async () => {
    await mcp.callTool({ name: "walk_open", arguments: { project: "lint", title: "Lint", buildRef: "b", id: "lint-refuse" } });
    const r: any = await mcp.callTool({ name: "walk_add_items", arguments: { walk: "lint-refuse", items: [
      { id: "publish", kind: "sequence", owner: "gate", title: "t", url: "https://app.example/admin/queue",
        steps: [{ do: "Open /shows/edc-2012 and note the date.", see: "x" }, { do: "Press Publish.", see: "y" }] } ] } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toBe("publish: step 1 sends the person to /shows/edc-2012, but Go opens https://app.example/admin/queue and nothing else, so nothing was added. Put what happens on /shows/edc-2012 on its own card with that url, in the same group. If /shows/edc-2012 is something they type and not a page, put it in quotes.");
    expect(text(await mcp.callTool({ name: "walk_read", arguments: { walk: "lint-refuse" } })).items).toEqual([]);
  });

  it("refuses a key the kind does not have, with the schema's own words", async () => {
    await mcp.callTool({ name: "walk_open", arguments: { project: "lint", title: "Lint", buildRef: "b", id: "lint-strict" } });
    const r: any = await mcp.callTool({ name: "walk_add_items", arguments: { walk: "lint-strict", items: [
      { id: "n1", kind: "info", owner: "gate", title: "t", body: "b", pass: "press pass" } ] } })
      .catch((e: unknown) => ({ isError: true, content: [{ text: String(e) }] }));
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("n1: info has no `pass`, so nothing was added.");
    expect(text(await mcp.callTool({ name: "walk_read", arguments: { walk: "lint-strict" } })).items).toEqual([]);
  });

  it("adds an info that asks, and hands back one note", async () => {
    await mcp.callTool({ name: "walk_open", arguments: { project: "lint", title: "Lint", buildRef: "b", id: "lint-note" } });
    const r = text(await mcp.callTool({ name: "walk_add_items", arguments: { walk: "lint-note", items: [
      { id: "deploy-word", kind: "info", owner: "gate", title: "Deploy is waiting", body: "Say deploy the site in chat and I try once more." } ] } }));
    expect(r.seqs).toEqual([1]);
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0].code).toBe("info-asks");
    const clean = text(await mcp.callTool({ name: "walk_add_items", arguments: { walk: "lint-note", items: [
      { id: "landed", kind: "info", owner: "gate", title: "Landed", body: "The press kit landed." } ] } }));
    expect("notes" in clean).toBe(false);
  });

  it("notes a brief that names a position, on walk_open", async () => {
    const w = text(await mcp.callTool({ name: "walk_open", arguments: { project: "lint", title: "Lint", buildRef: "b", id: "lint-brief",
      brief: "The first cards are just looking." } }));
    expect(w.notes.map((n: { code: string }) => n.code)).toEqual(["brief-order"]);
    const clean = text(await mcp.callTool({ name: "walk_open", arguments: { project: "lint", title: "Lint", buildRef: "b", id: "lint-brief-ok",
      brief: "The Reading group is just looking." } }));
    expect("notes" in clean).toBe(false);
  });
});

describe("an empty wait", () => {
  const ctx = { url: "http://127.0.0.1:9340/", viewport: [1, 1] as [number, number], console: [], userAgent: "ua" };
  const look = (id: string) => ({ id, kind: "look" as const, owner: "gate", title: id, url: "http://127.0.0.1:9340/", do: "d", see: "s", pass: "p", expect: [] });

  it("returns at once with next when no card is open, and blocks as before while one is", async () => {
    await mcp.callTool({ name: "walk_open", arguments: { project: "early", title: "Early", buildRef: "b", id: "early" } });
    let t = Date.now();
    const none = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "early", after: 0, timeoutMs: 280000 } }));
    expect(Date.now() - t).toBeLessThan(5000);
    expect(none.verdicts).toEqual([]);
    expect(none.open).toEqual({ cards: [], asks: [] });
    expect(none.next).toContain(NOTHING_OPEN);
    await mcp.callTool({ name: "walk_add_items", arguments: { walk: "early", items: [look("a")] } });
    t = Date.now();
    const blocked = text(await mcp.callTool({ name: "walk_wait", arguments: { walk: "early", after: 0, timeoutMs: 400 } }));
    expect(Date.now() - t).toBeGreaterThanOrEqual(350);
    expect(blocked.open).toEqual({ cards: ["a"], asks: [] });
    // A card open: nothing about waiting to say. Viewers is 0 here, so next is
    // the connect line alone.
    expect(blocked.next).not.toContain(NOTHING_OPEN);
    expect(blocked.next).toContain("press Connect");
    // A verdict during the wait wakes it, as before.
    t = Date.now();
    const woke = mcp.callTool({ name: "walk_wait", arguments: { walk: "early", after: 0, timeoutMs: 280000 } });
    await new Promise(r => setTimeout(r, 50));
    await store.addVerdict("early", { itemId: "a", kind: "pass", text: "ok", nonce: "n-early-1", context: ctx });
    expect(text(await woke).verdicts[0].text).toBe("ok");
    expect(Date.now() - t).toBeLessThan(5000);
  });
});

describe("an empty wait, and a verdict that lands between its two reads", () => {
  const ctx = { url: "http://127.0.0.1:9340/", viewport: [1, 1] as [number, number], console: [], userAgent: "ua" };

  // Found in review. walk_wait asks the daemon for verdicts and then reads the
  // walk for what is open. A verdict that matures between the two closes the
  // last card in the read without being in the wait, and the agent was told
  // "no card is waiting" and to stop calling, with that verdict unheard.
  it("hands back the verdict that closed the last card, never a stop", async () => {
    const real = new DaemonClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, os.tmpdir());
    for (const timeoutMs of [0, 280000]) {
      const walk = `race-${timeoutMs}`;
      let landed = false;
      const racing = new Proxy(real, { get(t, k) {
        if (k !== "read") { const v = Reflect.get(t, k, t); return typeof v === "function" ? v.bind(t) : v; }
        return async (w: string, after?: number) => {
          if (w === walk && !landed) { landed = true; await store.addVerdict(walk, { itemId: "a", kind: "pass", text: "just in time", nonce: `n-${walk}`, context: ctx }); }
          return t.read(w, after);
        };
      } });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await buildServer(racing).connect(a);
      const agent = new Client({ name: "race", version: "0" }); await agent.connect(b);
      await agent.callTool({ name: "walk_open", arguments: { project: "race", title: "Race", buildRef: "b", id: walk } });
      await agent.callTool({ name: "walk_add_items", arguments: { walk, items: [
        { id: "a", kind: "look", owner: "gate", title: "a", url: "http://127.0.0.1:9340/", do: "d", see: "s", pass: "p" }] } });
      const t = Date.now();
      const r = text(await agent.callTool({ name: "walk_wait", arguments: { walk, after: 0, timeoutMs } }));
      expect(Date.now() - t).toBeLessThan(5000);
      expect(landed).toBe(true);
      expect(r.verdicts.map((v: { text: string }) => v.text), walk).toEqual(["just in time"]);
      expect("next" in r, walk).toBe(false);
      // And the call after it is the one that says nothing is open.
      const after = text(await agent.callTool({ name: "walk_wait", arguments: { walk, after: r.cursor, timeoutMs } }));
      expect(after.verdicts).toEqual([]);
      expect(after.next).toContain(NOTHING_OPEN);
      await agent.close();
    }
  });
});

/**
 * A client that never shows instructions (REPORTED for some): every fact the
 * loop needs is in a description or a result. This walk is scripted without
 * reading getInstructions().
 */
describe("a walk with no instructions", () => {
  const ctx = { url: "http://127.0.0.1:9340/", viewport: [1, 1] as [number, number], console: [], userAgent: "ua" };
  const look = (id: string) => ({ id, kind: "look" as const, owner: "gate", title: id, url: "http://127.0.0.1:9340/", do: "d", see: "s", pass: "p", expect: [] });

  it("says each fact in a description or a result", async () => {
    const tools = Object.fromEntries((await mcp.listTools()).tools.map(t => [t.name, t.description ?? ""]));
    const said: string[] = [...Object.values(tools)];
    const call = async (name: string, args: Record<string, unknown>) => {
      const r: any = await mcp.callTool({ name, arguments: args });
      said.push(r.content[0].text);
      return r.isError ? r : JSON.parse(r.content[0].text);
    };
    const walk = "no-instructions";
    const w = await call("walk_open", { project: "noi", title: "No instructions", buildRef: "b", id: walk });
    expect(w.viewers).toBe(0);
    expect((await call("walk_add_items", { walk, items: [{ ...look("off"), do: "Go to /elsewhere and press Save." }] })).isError).toBe(true);
    await call("walk_add_items", { walk, items: [look("a"), look("b")] });
    await store.addVerdict(walk, { itemId: "a", kind: "ask", text: "which build?", nonce: "n-noi-1", context: ctx });
    await store.addVerdict(walk, { itemId: "b", kind: "pass", text: "ok", nonce: "n-noi-2", context: ctx });
    let cursor = (await call("walk_wait", { walk, after: 0, timeoutMs: 0 })).cursor;
    // An ask owed and no card open: returns at once, saying so.
    const owed = await call("walk_wait", { walk, after: cursor, timeoutMs: 280000 });
    expect(owed.next).toContain("You owe an answer on a");
    await call("walk_add_items", { walk, items: [{ id: "a-reply", kind: "info", owner: "gate", title: "This one", body: "The build from this morning.", supersedes: "a", group: "g" }] });
    await store.addVerdict(walk, { itemId: "a", kind: "pass", text: "ok then", nonce: "n-noi-3", context: ctx });
    cursor = (await call("walk_wait", { walk, after: cursor, timeoutMs: 0 })).cursor;
    await store.addVerdict(walk, { itemId: "a", kind: "undo", text: "", nonce: "n-noi-4", context: ctx });
    const undo = await call("walk_wait", { walk, after: cursor, timeoutMs: 0 });
    expect(undo.verdicts[0].kind).toBe("undo");
    cursor = undo.cursor;
    await store.addVerdict(walk, { itemId: "a", kind: "pass", text: "ok again", nonce: "n-noi-5", context: ctx });
    cursor = (await call("walk_wait", { walk, after: cursor, timeoutMs: 0 })).cursor;
    const nothing = await call("walk_wait", { walk, after: cursor, timeoutMs: 280000 });
    expect(nothing.open).toEqual({ cards: [], asks: [] });

    const flat = said.join("\n");
    for (const fact of [
      "Nothing can push to you",                       // the loop
      "This is the only way you hear the person",      // nothing can push
      "Loop on the returned cursor",                    // how to wait
      "280000",
      "walk_wait returns at once until a card is open", // when to stop
      "Answer in the pane",                             // an ask
      "You owe an answer on a",
      "quote it exactly",                               // verdict text
      "Unwind what you built on it",                    // undo
      "Pick the kind by what the person must do",       // how to write a card
      "so nothing was added",                           // a refusal
      "press Connect",                                  // viewers 0
    ]) expect(flat, fact).toContain(fact);
  });
});
