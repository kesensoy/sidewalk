/**
 * What the store said when the panel asked it, before offering *Update the panel*.
 *
 * The button used to be offered on sight, and for the day or two after a
 * release — the store still reviewing, the daemon already replaced by the
 * plugin — every press of it ended on a line saying there was nothing newer.
 * So when the panel is the older half the panel asks first, once, and offers
 * the press only when there is something it could fetch:
 *
 * - `available`: the store has a newer panel. The button is offered.
 * - `none`: the store has nothing newer. No button; a line saying the notice
 *   clears on its own when the store catches up.
 * - `unknown`: Chrome rate-limited the check, or it threw. Unknown is not
 *   "none", so the button is offered, as it always was.
 * - `checking`: the answer is on its way, within a second. Neither the button
 *   nor the line, so nothing is offered that the answer then takes back.
 */
export type StoreAnswer = "checking" | "available" | "none" | "unknown";

/**
 * The one word out of `requestUpdateCheck`'s answer. The promise form resolves
 * `{status, version}` and the callback form passed the status on its own; a
 * browser is free to be either.
 */
export function updateStatus(r: unknown): unknown {
  return typeof r === "string" ? r : (r as { status?: unknown } | null | undefined)?.status;
}

export function storeAnswer(status: unknown): Exclude<StoreAnswer, "checking"> {
  return status === "update_available" ? "available" : status === "no_update" ? "none" : "unknown";
}

/**
 * One check per daemon version, held for the life of the pane.
 *
 * Asked when the notice first becomes due, and again only when the daemon
 * starts claiming a different version — a repaint is not a reason, and Chrome
 * throttles a check asked too often. A reload of the pane starts it fresh,
 * which is the other time asking again is right. An answer that arrives after
 * the daemon has moved on is about a notice that is gone, and is dropped.
 */
export class StoreCheck {
  private daemon: string | undefined;
  private answer: StoreAnswer | undefined;
  constructor(private readonly answered: () => void) {}

  /** The answer for this daemon version, asking `ask` the first time it is wanted. */
  for(daemon: string, ask: () => Promise<unknown>): StoreAnswer {
    if (this.daemon === daemon && this.answer) return this.answer;
    this.daemon = daemon;
    this.answer = "checking";
    void (async () => {
      let status: unknown;
      try { status = updateStatus(await ask()); }
      catch (e) { console.warn("sidewalk: Chrome would not check for an update", e); }
      if (this.daemon !== daemon) return;
      this.answer = storeAnswer(status);
      this.answered();
    })();
    return "checking";
  }

  /** What is known for this daemon version, without asking. */
  known(daemon: string): StoreAnswer | undefined {
    return this.daemon === daemon ? this.answer : undefined;
  }
}
