/**
 * What an agent is told to do with a question the person asked back.
 *
 * An early agent session answered one in its own chat, where the
 * person never saw it — and nothing in the verdict had told it otherwise. So
 * the instruction rides the verdict itself, on every `ask` the agent is handed:
 * one line it cannot miss, naming the item so the reply lands in the same group
 * as the card the question came off.
 *
 * It is not stored. The daemon's record stays as the person filed it; this is
 * the MCP server dressing a read for the agent, the same place `screenshotPath`
 * is added.
 *
 * `openAsks` — which asks are still waiting — moved to the daemon (`walkd`'s
 * `asks.ts`) when `walk_add_items` began refusing a `supersedes` that names
 * anything but an open ask (found on an early walk). The store and this listing have to answer
 * the same question, so there is one copy of the rule and this is a re-export
 * of it.
 */
export { openAsks, stillOpen, type OpenAsk, type Open } from "sidewalk-walkd";
import type { Open } from "sidewalk-walkd";

/**
 * The result lines (sidewalk 1.3.0): what a result needs from the agent, said
 * in the result at the one moment it matters, instead of in server
 * instructions a client may cut or never show. `next` is what to do now; the
 * `reply` line on an ask is 1.2.2's, unchanged, because it was followed 4
 * times out of 4.
 */
export const nobody = (version: string) =>
  `viewers is 0, so nobody is watching. Tell the person to open the sidewalk side panel and press Connect. If Connect does not work, the panel's gear shows the command to run and the field to paste into. Never ask the person for that value and never print it. The command is npx -y sidewalk-walkd@${version} token --copy; it puts the token on their clipboard for a short while.`;

export const STARTED = `This session started walkd itself, so the person has seen nothing about it yet.`;

export const OPEN_NEXT = `Add cards with walk_add_items, then loop on walk_wait(after: cursor). Nothing can push to you.`;

export const openNext = ({ viewers, started, version }: { viewers?: number; started?: boolean; version: string }) =>
  [OPEN_NEXT, viewers === 0 ? nobody(version) : "", viewers === 0 && started ? STARTED : ""].filter(Boolean).join(" ");

export const NOTHING_OPEN = `No card is waiting on the person and no ask is waiting on you, so waiting hears nothing. Add cards, close the walk if it is done, or say once in chat what you need. walk_wait returns at once until a card is open.`;

export const youOwe = (ids: string[]) =>
  `You owe an answer on ${ids.join(", ")}: add an info or question item with supersedes set to that id.`;

export const NO_CARD = `No card is waiting on the person, so walk_wait returns at once until one is.`;

/** After the connect lines on an empty wait: they repeat on every one while viewers is 0, and the person should hear them once. */
export const SAY_ONCE = `Say so once, not on every empty wait.`;

export const waitNext = ({ viewers, open, version }: { viewers?: number; open?: Open; version: string }): string | undefined => {
  const parts: string[] = [];
  if (open && open.cards.length === 0) parts.push(open.asks.length ? `${youOwe(open.asks)} ${NO_CARD}` : NOTHING_OPEN);
  else if (open && open.asks.length) parts.push(youOwe(open.asks));
  if (viewers === 0) parts.push(`${nobody(version)} ${SAY_ONCE}`);
  return parts.length ? parts.join(" ") : undefined;
};

/** 1.2.2's line, byte for byte: it was followed 4 times out of 4. */
export const replyLine = (itemId: string) =>
  `Answer in the pane: add an info or question item on this walk, in the same group as ${itemId}, with supersedes set to ${itemId}. That is what marks the ask answered. The person is reading the pane, not your chat. Reply only when you have the answer; if the ask can be read two ways, make it a question whose options are the readings.`;

export const undoNext = (itemId: string, retracts: number | undefined) =>
  `The person took back verdict ${retracts} on ${itemId}. Unwind what you built on it. ${itemId} is open again: expect a new answer.`;

export const BLOCKED_NEXT = `The pane filed this itself; it is not the person's answer. text names what failed: the page did not meet the card's expect, or the browser would not take a css or url string in it. Fix the page. If the expect is the wrong one, withdraw the card and add it again under a new id.`;

export const SHOT_OFF = `No screenshot: the person has screenshots turned down in the pane's settings. Capture did not fail.`;

type VerdictLike = { kind: string; itemId: string; retracts?: number; context?: { screenshotError?: string } };

export const verdictNext = (v: VerdictLike): string | undefined =>
  v.kind === "undo" ? undoNext(v.itemId, v.retracts)
  : v.kind === "blocked" ? BLOCKED_NEXT
  : v.context?.screenshotError?.startsWith("off:") ? SHOT_OFF
  : undefined;

/** The `reply` line on an `ask`, `next` on an undo, a blocked verdict or a screenshot turned off, and nothing added to any other. */
export function withReply<V extends VerdictLike>(v: V): V & { reply?: string; next?: string } {
  if (v.kind === "ask") return { ...v, reply: replyLine(v.itemId) };
  const next = verdictNext(v);
  return next === undefined ? v : { ...v, next };
}
