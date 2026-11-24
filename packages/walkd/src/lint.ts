/**
 * The checks on a card that sidewalk can make in code, so a rule is said at the
 * moment it is broken instead of in prose an agent may never be shown. Pure
 * functions, no I/O. Exported beside `openAsks` so `sidewalk-mcp` runs the one
 * copy; the daemon's own add path does not call them.
 *
 * - `refusals(item)`: any entry and the whole add is refused, nothing is added.
 * - `notes(item)`: returned in walk_add_items' result; the items are added.
 * - `briefNotes(brief)`: returned in walk_open's result.
 *
 * A failure found in a walk is closed by a fixture first
 * (`src/fixtures/lint/bad/`), and the fixture decides where the fix goes:
 * a refusal when code can tell with no false alarm on `good/`, a note when it
 * can only suspect, and `todo/` when nothing here can hold it.
 */
import type { ItemInput } from "./schema/index.js";

export type LintHit = { code: string; text: string };

/** Loose on purpose: the checks run on stored cards and on fixtures as well as on parsed input. */
type Card = Partial<ItemInput> & { kind?: string; id?: string; title?: string; url?: string; do?: string; body?: string;
  supersedes?: string; steps?: { do?: string }[] };

// A go-to word, then an address: a full url, or a path that starts with "/".
// A quoted path does not match, which is the way out for something the person types.
// The word must be an instruction: "it will open /billing", "press it to open
// /billing" and "do not open /billing" say what the page does or what to
// leave alone, so a go-to word right after one of those is not matched.
const NAV = /(?<!(?:\b(?:will|would|should|may|might|can|could|to|not|never)|n['’]t)\s+)\b(?:go(?:\s+back)?\s+to|open|visit|navigate\s+to|head\s+to|load|browse\s+to|switch\s+to|back\s+on)\s+(?:the\s+)?(?:page\s+|address\s+|url\s+)?(https?:\/\/[^\s"'<>)]+|\/[A-Za-z0-9][^\s"'<>),;]*)/gi;

// What follows an address in a sentence and is not part of it.
const TRAILING = /[.,;:!?…*\]”’]+$/;
// A file on the person's disk, not a page: "Open /tmp/demo.csv with the Upload button."
const FILE_ROOT = /^\/(?:tmp|usr|etc|var|opt|mnt|Users|Applications|Library|System|Volumes)(?:\/|$)/;
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/;

// The page an address names, for telling two apart: host, port and path. The
// scheme, the query, the hash, a trailing slash and letter case are left out,
// and localhost is 127.0.0.1, so only a different page is ever refused.
const pageOf = (raw: string | undefined, base?: string): string | null => {
  try {
    const u = new URL(String(raw), base);
    const host = LOOPBACK.test(u.hostname) ? "localhost" : u.hostname;
    return `${host}:${u.port}${u.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch { return null; }
};

/** Every place a card's `do` tells the person to open a page that is not the card's url. */
export function offPage(item: Card): { step: number; named: string }[] {
  if (item.kind !== "look" && item.kind !== "sequence") return [];
  const home = pageOf(item.url);
  if (!home) return [];
  const dos: [number, string | undefined][] = item.kind === "look" ? [[0, item.do]] : (item.steps ?? []).map((s, i) => [i + 1, s.do]);
  const out: { step: number; named: string }[] = [];
  for (const [n, text] of dos) {
    for (const m of String(text ?? "").matchAll(NAV)) {
      const named = m[1].replace(TRAILING, "");
      if (FILE_ROOT.test(named)) continue;
      const there = pageOf(named, item.url);
      if (there && there !== home) out.push({ step: n, named });
    }
  }
  return out;
}

export function refusals(item: Card): LintHit[] {
  const off = offPage(item);
  if (!off.length) return [];
  const o = off[0];
  const where = item.kind === "look" ? "`do`" : `step ${o.step}`;
  return [{ code: "step-off-page", text: `${item.id}: ${where} sends the person to ${o.named}, but Go opens ${item.url} and nothing else, so nothing was added. Put what happens on ${o.named} on its own card with that url, in the same group. If ${o.named} is something they type and not a page, put it in quotes.` }];
}

// A question mark counts when it ends a word, not inside an address (?q=) or a quoted title.
const ASKS = /\?(?!\S)|\b(?:tell me|let me know|say\b[^.]{0,40}\bin (?:the )?chat|your word|dismiss (?:this )?when|when (?:you are |you're )?done|please|run:|paste)\b/i;
const HOLDING = /\b(?:listening|looking into (?:it|this|that)|investigating|working on it|stand by|get back to you|i(?:'ll| will) (?:check|look|find out|reply|answer|update|get back))\b/i;

export function notes(item: Card): LintHit[] {
  const out: LintHit[] = [];
  const text = `${item.title}\n${item.body ?? ""}`;
  // A reply is exempt from info-asks: an answer may tell the person how to do something.
  if (item.kind === "info" && item.supersedes === undefined) {
    const m = text.match(ASKS);
    if (m) out.push({ code: "info-asks", text: `${item.id}: this info reads as a request ("${m[0]}"). An info has one button, Dismiss, and a dismiss tells you nothing. If the person must do or decide something, withdraw ${item.id} and add a question, a look or a sequence.` });
  }
  if (item.supersedes !== undefined && (item.kind === "info" || item.kind === "question")) {
    const m = text.match(HOLDING);
    if (m) out.push({ code: "holding-reply", text: `${item.id}: this reply marked the ask on ${item.supersedes} answered, and the pane shows it that way ("${m[0]}"). If it is not the answer yet, withdraw ${item.id}: the ask opens again, and you reply once you know.` });
  }
  return out;
}

const ORDER = /\b(?:first|last|top|bottom)\s+(?:few\s+|two\s+|three\s+)?(?:cards?|ones?|groups?|items?)\b|\b(?:at|from) the (?:top|bottom)\b/i;

export function briefNotes(brief: string | undefined): LintHit[] {
  const m = String(brief ?? "").match(ORDER);
  return m ? [{ code: "brief-order", text: `brief: "${m[0]}" is a position. The pane puts the newest group on top, so positions move as groups land. Name the group instead: call walk_open again with this walk's id and the new brief.` }] : [];
}
