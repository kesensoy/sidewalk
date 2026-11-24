import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { briefNotes, notes, refusals } from "sidewalk-walkd";
import { itemInputSchema, walkInputSchema, type Verdict } from "sidewalk-walkd/schema";
import type { DaemonClient } from "./client.js";
import { INSTRUCTIONS } from "./instructions.js";
import { openAsks, openNext, stillOpen, waitNext, withReply } from "./ask.js";

/** What the MCP handshake tells a client this server is, kept the package's
 *  own so it cannot drift from the number npm shows. From dist/server.js and
 *  from src/server.ts alike, ../package.json is this package's. */
export const VERSION: string = createRequire(import.meta.url)("../package.json").version;

/**
 * The six tool descriptions (sidewalk 1.3.0). A description arrives whole when
 * the tool is loaded, so the rules about a tool live here and in the field help
 * (`sidewalk-walkd`'s schema), not in the server instructions, which Claude
 * Code cuts at 4,096 characters. Budgets, held by server.test.ts: 3,000 for
 * walk_add_items, 1,000 for each of the others. walk_add_items keeps its rules
 * inside the first 2,048 characters, where older Claude Code cut a description,
 * and its example last.
 */
export const DESCRIPTIONS = {
  walk_open: `Open a walk, or reopen one. Call it once per build, when the build is live. brief is two or three sentences the person reads first, under the title: what this build is and what to know before starting. It stays put while cards move, so name groups in it and never point at a card by its position (first, last, top, bottom). Reopening with a new brief replaces it. Returns the walk, viewers (how many side panels are watching) and next (what to do now, and what to tell the person when viewers is 0). notes, when present, name something to fix in the brief.`,

  walk_add_items: `Add cards to a walk. Returns {seqs}. A card that is wrong in a way sidewalk can check is not added, and the error says why. A card it took but doubts adds notes to the result: fix what each one names before you wait.

Pick the kind by what the person must do.
- look: one thing to judge on one page. url, do, see, pass.
- sequence: one page, 2–8 steps in order, each do → see. The person ticks the steps and gives one verdict; its steps says which were ticked. Use it for press, then try, then try again on one page. Several looks for one path on one page should be one sequence.
- question: a decision. title and 2–4 options, the one you recommend first. That is the whole card unless the decision is big. Something the person must do away from the page, such as run a command or type a word in your chat, is a question too: say what to do in the title and give it a Done option, so their press wakes you.
- info: a note that work landed, or the full answer to an ask. Its one button is Dismiss and a dismiss tells you nothing, so an info asks for nothing. Orientation goes in the walk's brief.

Go opens the card's url and nothing else, so every step happens on that page. A step never sends the person to another page. A path across pages is one card per page, in one group; cards in a group keep the order you add them. A step outside the browser (an app, a phone) says so in the step.

A card carries every input the person needs: the channel, the key, the file. Do your own steps before the card goes up. Write for the person in plain words. No finding codes, no internal names.

group is the feature the card belongs to. The pane puts the newest group on top, so the first group you add sinks as more land. Point at a group by its name, never by first, last, above or below.

expect holds what must be true of the page before the card shows, such as being signed in. When it does not hold, the pane files a blocked verdict itself and the person never sees a broken card.

A card with a verdict is closed. The rest of a half-done sequence is a new card. Add cards as work lands.

To answer an ask, add an info or question with supersedes set to the asked item's id, in the same group. Any reply marks the ask answered.

Example:
{"walk":"w1","items":[{"kind":"sequence","id":"lock-1","owner":"agent","group":"Channel lock","title":"Lock a channel, then clear it","url":"https://app.example/settings/channels","steps":[{"do":"Press Lock on the row named general.","see":"A padlock shows on the row."},{"do":"Reload the page.","see":"The padlock is still there."},{"do":"Press Lock again.","see":"The padlock is gone."}],"pass":"The lock holds through a reload, then clears."},{"kind":"question","id":"lock-q","owner":"agent","group":"Channel lock","title":"Should a locked channel hide from search?","options":["Hide it","Keep it listed"]}]}`,

  walk_wait: `Wait for verdicts after cursor \`after\`. This is the only way you hear the person. timeoutMs 0 returns what is there now: use it when other work of yours reports back. 280000 waits for a verdict: use it when nothing else is running. Loop on the returned cursor. Returns {verdicts, cursor, closed}. A verdict's text is the person's own words: quote it exactly. Kinds: pass, pass-note, issue, skip, decision (with option), dismiss, ask, undo, blocked (the pane's own, filed when an expect did not hold). A verdict reaches you about 10 seconds after the person files it, their time to take it back. An issue carries screenshotPath, a file you can read. A verdict that needs something from you carries reply or next: do what it says. An empty result adds viewers and open: open.cards wait on the person, open.asks wait on you. With cards open, an empty wait is not news: call again and say nothing. When open.cards is empty the call returns at once with next, because no card is waiting on the person.`,

  walk_read: `Read the walk: its header, every item, and verdicts after \`after\` (absent or 0 = all). For picking a walk back up; walk_wait is the loop. Also returns openAsks, every ask nothing has answered yet. On each item the latest verdict that is not blocked is the one that counts. Values behind a card's Copy buttons are never returned.`,

  walk_withdraw: `Withdraw an item that was wrong or is no longer needed. It stays in the record, struck through, with your reason. Withdrawing a reply opens its ask again. A page that is not ready is what expect is for.`,

  walk_close: `Close the walk with a summary the person reads. Waiters return closed: true. No more items or verdicts.`,
} as const;

type Waited = { verdicts: Verdict[]; cursor: number; closed: boolean };

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });
const err = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: (e as Error).message }] });
const run = async (fn: () => Promise<unknown>) => { try { return ok(await fn()); } catch (e) { return err(e); } };

export function buildServer(client: DaemonClient): McpServer {
  const s = new McpServer({ name: "sidewalk", version: VERSION }, { instructions: INSTRUCTIONS });
  s.registerTool("walk_open", {
    description: DESCRIPTIONS.walk_open,
    inputSchema: walkInputSchema.shape,
  }, (a) => run(async () => {
    const w = await client.open(a);
    // `viewers` and `started` are what let the agent open its mouth about the
    // panel at the only moment it could know to: a walk opened with nobody
    // watching, on a daemon this process started itself, is install day. The
    // connect command rides `next` at that moment and nowhere else.
    const viewers = await client.viewers();
    const n = briefNotes(a.brief);
    return { ...w, ...(viewers === undefined ? {} : { viewers }), ...(client.started ? { started: true } : {}),
      next: openNext({ viewers, started: client.started, version: VERSION }), ...(n.length ? { notes: n } : {}) };
  }));
  s.registerTool("walk_add_items", {
    description: DESCRIPTIONS.walk_add_items,
    inputSchema: { walk: z.string(), items: z.array(itemInputSchema).min(1) },
  }, (a) => run(async () => {
    // Refused here, before the daemon is asked, so a refused add spends no seq
    // and the check holds whatever daemon is answering.
    const refused = a.items.flatMap(i => refusals(i));
    if (refused.length) throw new Error(refused.map(r => r.text).join("\n"));
    const seqs = (await client.addItems(a.walk, a.items)).map(i => i.seq);
    const n = a.items.flatMap(i => notes(i));
    return { seqs, ...(n.length ? { notes: n } : {}) };
  }));
  s.registerTool("walk_withdraw", {
    description: DESCRIPTIONS.walk_withdraw,
    inputSchema: { walk: z.string(), itemId: z.string(), reason: z.string() },
  }, (a) => run(() => client.withdraw(a.walk, a.itemId, a.reason)));
  s.registerTool("walk_wait", {
    description: DESCRIPTIONS.walk_wait,
    inputSchema: { walk: z.string(), after: z.number().int().min(0), timeoutMs: z.number().int().min(0).max(280000) },
  }, (a) => run(async () => {
    const answered = async (r: Waited) => {
      const project = await client.projectOf(a.walk);
      return { ...r, verdicts: r.verdicts.map(v => withReply({ ...v, screenshotPath: client.shotPath({ project, id: a.walk }, v) })) };
    };
    // What the pane still holds: the daemon's list, not the agent's memory of
    // it. A read that fails leaves the field off, as viewers does.
    const openNow = () => client.read(a.walk, 0).then(w => stillOpen(w.items, w.verdicts)).catch(() => undefined);
    // An empty wait is the one that might mean nobody is there, so it is the
    // one that carries the count. A wait with verdicts in it has an answer from
    // a person already, and needs no telling.
    const empty = async (r: Waited, open: Awaited<ReturnType<typeof openNow>>) => {
      const viewers = await client.viewers();
      const next = waitNext({ viewers, open, version: VERSION });
      return { ...r, ...(viewers === undefined ? {} : { viewers }), ...(open === undefined ? {} : { open }), ...(next === undefined ? {} : { next }) };
    };
    // An empty answer is settled before it is handed back. The list of open
    // cards is read after the wait, and a verdict that matures between the two
    // closes its card in that read without being in the wait: told "no card is
    // open" the agent would stop calling with a verdict it never heard. So
    // when the read finds no card open, the wait is asked once more, and what
    // closed the last card is returned in the same call.
    // `done` is true when no card is open, which is when a wait returns at once.
    const settled = async (r: Waited): Promise<{ done: boolean; result: () => Promise<unknown> }> => {
      const open = await openNow();
      if (!open || open.cards.length) return { done: false, result: () => empty(r, open) };
      const again = await client.wait(a.walk, a.after, 0);
      return { done: true, result: async () => again.verdicts.length ? answered(again) : again.closed ? again : empty(again, open) };
    };
    const now = await client.wait(a.walk, a.after, 0);
    if (now.verdicts.length) return answered(now);
    if (now.closed) return now;
    // Nothing on the pane can answer a wait when no card is open, so it returns
    // at once and says so, instead of blocking for minutes on silence (walk 16:
    // 44 empty waits over 201 minutes with nothing open). A verdict still
    // inside the person's take-back window is not in this read, so its card
    // counts as open and the wait below blocks until it matures.
    const first = await settled(now);
    if (a.timeoutMs === 0 || first.done) return first.result();
    const r = await client.wait(a.walk, a.after, a.timeoutMs);
    if (r.verdicts.length) return answered(r);
    if (r.closed) return r;
    return (await settled(r)).result();
  }));
  s.registerTool("walk_read", {
    description: DESCRIPTIONS.walk_read,
    inputSchema: { walk: z.string(), after: z.number().int().min(0).optional() },
  }, (a) => run(async () => { const r = await client.read(a.walk, a.after ?? 0);
    return { ...r, verdicts: r.verdicts.map(v => withReply({ ...v, screenshotPath: client.shotPath(r.walk, v) })), openAsks: openAsks(r.items, r.verdicts) }; }));
  s.registerTool("walk_close", {
    description: DESCRIPTIONS.walk_close,
    inputSchema: { walk: z.string(), summary: z.string() },
  }, (a) => run(() => client.close(a.walk, a.summary)));
  return s;
}
