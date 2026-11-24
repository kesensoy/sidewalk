import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { briefNotes, notes, refusals } from "./lint.js";
import { itemInputSchema } from "./schema/index.js";

const look = (d: string) => ({ id: "p", owner: "a", title: "t", kind: "look" as const, url: "https://app.example/settings", do: d, see: "s", pass: "p" });

describe("step-off-page", () => {
  it("refuses a go-to word followed by another page, naming the step and the way out", () => {
    const seq = { kind: "sequence" as const, id: "publish", owner: "a", title: "t", url: "https://app.example/admin/queue",
      steps: [{ do: "Open /shows/edc-2012 and note the date.", see: "x" }, { do: "Press Publish.", see: "y" }] };
    expect(refusals(seq)).toEqual([{ code: "step-off-page", text: "publish: step 1 sends the person to /shows/edc-2012, but Go opens https://app.example/admin/queue and nothing else, so nothing was added. Put what happens on /shows/edc-2012 on its own card with that url, in the same group. If /shows/edc-2012 is something they type and not a page, put it in quotes." }]);
    expect(refusals(look("Open /billing."))[0].text).toMatch(/^p: do sends the person to \/billing,/);
    expect(refusals(look("Go to https://other.example/x."))).toHaveLength(1);
  });
  it("leaves alone what is typed, a key, a menu, the card's own page, and another surface", () => {
    for (const d of ['Type "/help" in the box.', 'Open "/help" from the menu.', "Press the / key.", "Toggle on/off twice.",
      "Open https://app.example/settings/ and press Save.", "Open https://app.example/settings?tab=2.", "Open the Settings menu.",
      "Enter 24/7 in the hours box.", "Load the page again.", "Switch to the Mac app."]) expect(refusals(look(d)), d).toEqual([]);
  });
  it("checks only looks and sequences", () => {
    expect(refusals({ id: "i", owner: "a", title: "Open /billing", kind: "info", body: "Open /billing." })).toEqual([]);
  });
});

describe("notes", () => {
  const reply = (body: string) => notes({ id: "r", owner: "a", kind: "info", supersedes: "x", title: "Re", body }).map(n => n.code);
  const info = (body: string) => notes({ id: "r", owner: "a", kind: "info", title: "Note", body }).map(n => n.code);
  it("notes a holding reply, and not a reply that only contains the words", () => {
    expect(reply("A lock covers the channel only; the row has a padlock on it.")).toEqual([]);
    expect(reply("Checking is done: the build passed.")).toEqual([]);
    expect(reply("I will check and get back to you.")).toEqual(["holding-reply"]);
    expect(reply("Looking into it now.")).toEqual(["holding-reply"]);
  });
  it("notes an info that asks, and never a reply for asking", () => {
    expect(info("1.24.0 is live on the download page.")).toEqual([]);
    expect(info("The press kit landed; nothing to do.")).toEqual([]);
    expect(info("Say deploy the site in chat and I try once more.")).toEqual(["info-asks"]);
    expect(reply("Paste the key there and press Enter.")).toEqual([]);
  });
  it("notes a brief that names a position", () => {
    expect(briefNotes("The first cards are just looking.")).toEqual([{ code: "brief-order", text: "brief: \"first cards\" is a position. The pane puts the newest group on top, so positions move as groups land. Name the group, and reopen the walk with the new brief." }]);
    expect(briefNotes("Sign in first at /login, then start with the Reading group.")).toEqual([]);
    expect(briefNotes(undefined)).toEqual([]);
  });
});

/**
 * The fixtures (plan §f). `bad/` holds a card that went wrong in a walk and the
 * code it must get; `good/` holds real cards that were fine, and a check that
 * flags one is wrong; `todo/` holds what no rung can hold yet, each with a line
 * on why. Values and project names are taken out.
 */
describe("the lint fixtures", () => {
  const dir = path.join(import.meta.dirname, "fixtures", "lint");
  type Fixture = { why: string; item?: Record<string, unknown>; brief?: string; refuse?: string[]; note?: string[] };
  const load = (sub: string) => fs.readdirSync(path.join(dir, sub)).filter(f => f.endsWith(".json"))
    .map(f => [f, JSON.parse(fs.readFileSync(path.join(dir, sub, f), "utf8")) as Fixture] as const);
  const codes = (fx: Fixture) => {
    if (fx.brief !== undefined) return { refuse: [], note: briefNotes(fx.brief).map(n => n.code) };
    // Each card is one the schema takes, so a fixture cannot pass on a shape no agent could send.
    const item = itemInputSchema.parse(fx.item);
    return { refuse: refusals(item).map(n => n.code), note: notes(item).map(n => n.code) };
  };

  it("every bad file yields its code", () => {
    const bad = load("bad");
    expect(bad.length).toBeGreaterThan(0);
    for (const [f, fx] of bad) {
      expect(fx.why, f).toBeTruthy();
      const got = codes(fx);
      expect(got.refuse, f).toEqual(fx.refuse ?? []);
      expect(got.note, f).toEqual(fx.note ?? []);
      // The file's name starts with the code it is for.
      expect([...(fx.refuse ?? []), ...(fx.note ?? [])], f).toContain(f.split(".")[0]);
    }
  });

  it("every good file yields nothing", () => {
    const good = load("good");
    expect(good.length).toBeGreaterThan(0);
    for (const [f, fx] of good) {
      expect(fx.why, f).toBeTruthy();
      expect(codes(fx), f).toEqual({ refuse: [], note: [] });
    }
  });

  it("every todo file says why it is there", () => {
    for (const [f, fx] of load("todo")) {
      expect(fx.why, f).toBeTruthy();
      expect(fx.item !== undefined || fx.brief !== undefined, f).toBe(true);
    }
  });
});
