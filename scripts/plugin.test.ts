/**
 * The Claude Code plugin in its two editions, and the marketplace that lists
 * one of them, checked against the shape the docs describe.
 *
 * - `plugin/` is the edition submitted to Anthropic's directory: two skills
 *   (setup, walk-author) and nothing that runs. The directory reads and scans
 *   only that folder, and accepts a local MCP server only from a verified
 *   organisation, so it carries none.
 * - `plugin-full/` is the edition the repository's own marketplace lists: the
 *   pinned MCP server and the walk-author skill. The marketplace entry keeps
 *   the name `sidewalk`, so existing `sidewalk@sidewalk` installs update in
 *   place.
 *
 * `claude plugin validate .`, `./plugin` and `./plugin-full` check the
 * marketplace, the manifests and the skills; none is on every machine, so these
 * are the parts `npm test` can hold on its own.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const readText = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const readJson = (f: string) => JSON.parse(readText(f));

const marketplace = readJson(".claude-plugin/marketplace.json");
const full = readJson("plugin-full/.claude-plugin/plugin.json");
const dir = readJson("plugin/.claude-plugin/plugin.json");
const mcpPkg = readJson("packages/sidewalk-mcp/package.json");
const EDITIONS = [["plugin", dir], ["plugin-full", full]] as const;

/** Every top-level key the manifest reference lists (2026-10-05). */
const MANIFEST_KEYS = new Set([
  "$schema", "name", "displayName", "version", "description", "author", "homepage", "repository",
  "license", "keywords", "metadata", "icon", "documentationUrl", "supportUrl", "privacyPolicyUrl",
  "termsOfServiceUrl", "defaultEnabled", "dependencies", "settings", "userConfig", "types",
  "channels", "skills", "commands", "agents", "hooks", "mcpServers", "lspServers", "outputStyles",
  "workflows", "experimental",
]);
/** The marketplace reference's top-level fields. */
const MARKETPLACE_KEYS = new Set(["$schema", "name", "description", "owner", "plugins", "metadata"]);

/** Every file under a folder, relative to the repo root with forward slashes. */
function walk(rel: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
/** Finder's droppings are gitignored and never reach the directory's scan. */
const tracked = (files: string[]) => files.filter(f => path.basename(f) !== ".DS_Store");
const textFiles = (rel: string) => tracked(walk(rel)).filter(f => !f.endsWith(".png"));

describe("the marketplace manifest", () => {
  it("has the three required fields", () => {
    expect(marketplace.name).toBe("sidewalk");
    expect(marketplace.owner?.name).toBeTruthy();
    expect(Array.isArray(marketplace.plugins)).toBe(true);
  });

  it("writes no key the docs do not list", () => {
    expect(Object.keys(marketplace).filter(k => !MARKETPLACE_KEYS.has(k))).toEqual([]);
  });

  it("lists exactly one plugin, the full edition, under the name its manifest uses", () => {
    expect(marketplace.plugins).toHaveLength(1);
    // The entry name is the install key of every existing `sidewalk@sidewalk`
    // install; renaming it would break them all.
    expect(marketplace.plugins[0].name).toBe("sidewalk");
    // An install by the manifest name fails when the two differ.
    expect(marketplace.plugins[0].name).toBe(full.name);
    // The marketplace's description is what a listing shows; one sentence, in
    // both places, so neither can go stale alone.
    expect(marketplace.plugins[0].description).toBe(full.description);
  });

  it("points at the full plugin folder, with no .. in the path", () => {
    const source: string = marketplace.plugins[0].source;
    expect(source).toBe("./plugin-full");
    expect(source).not.toContain("..");
    expect(fs.existsSync(path.join(root, source, ".claude-plugin/plugin.json"))).toBe(true);
  });
});

describe("the two plugin manifests", () => {
  it("are both named sidewalk, in kebab-case and not after Anthropic's own", () => {
    for (const [, m] of EDITIONS) {
      expect(m.name).toBe("sidewalk");
      expect(m.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(m.name).not.toMatch(/^(claude|anthropic|anthropics|cc-plugin)-/);
    }
  });

  it("write no key the docs do not list", () => {
    for (const [, m] of EDITIONS) expect(Object.keys(m).filter(k => !MANIFEST_KEYS.has(k))).toEqual([]);
  });

  it("carry the metadata a listing needs", () => {
    for (const [, m] of EDITIONS) {
      expect(m.description).toBeTruthy();
      expect(m.license).toBe("MIT");
      expect(m.author?.name).toBeTruthy();
      if (m.homepage !== undefined) expect(() => new URL(m.homepage)).not.toThrow();
      expect(() => new URL(m.repository)).not.toThrow();
    }
  });

  it("differ by exactly mcpServers, and by what each says it holds", () => {
    const keys = (m: object) => Object.keys(m).sort();
    expect(keys(full).filter(k => !keys(dir).includes(k))).toEqual(["mcpServers"]);
    expect(keys(dir).filter(k => !keys(full).includes(k))).toEqual([]);
    for (const k of keys(dir)) if (k !== "description") expect(dir[k], k).toEqual(full[k]);
    // The directory edition must not claim a server it does not carry.
    expect(dir.description).not.toContain("MCP server");
  });

  it("the full edition runs the published MCP server, pinned to this release, not a path", () => {
    const servers = full.mcpServers;
    expect(Object.keys(servers)).toEqual(["sidewalk"]);
    const { command, args } = servers.sidewalk;
    expect(command).toBe("npx");
    expect(args).toEqual(["-y", `sidewalk-mcp@${mcpPkg.version}`]);
    // Exact, not `^` or `~`: npx serves a range from whatever it cached first
    // and never asks the registry again, so a range would not deliver patches
    // and would make the manifest say less than it does now.
    expect(mcpPkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(args[1].split("@")[1]).toMatch(/^\d+\.\d+\.\d+$/);
    // A path into the plugin would run the checkout, not the release.
    expect(args.join(" ")).not.toContain("CLAUDE_PLUGIN_ROOT");
    expect(args.join(" ")).not.toContain("/");
  });

  it("each edition ships what a listing needs beside the manifest", () => {
    for (const [folder, m] of EDITIONS) {
      expect(fs.existsSync(path.join(root, folder, "LICENSE")), folder).toBe(true);
      // The icon the manifest declares is the file that exists.
      expect(m.icon).toBe("./.claude-plugin/icon.png");
      expect(fs.existsSync(path.join(root, folder, m.icon)), folder).toBe(true);
      // No package.json beside the manifest: Claude Code would npm-install its
      // lockfile into every copy of the plugin, for a server npx fetches anyway.
      expect(fs.existsSync(path.join(root, folder, "package.json")), folder).toBe(false);
      // The README is the listing's description; the directory wants 40 words
      // outside code blocks.
      const prose = readText(`${folder}/README.md`).replace(/```[\s\S]*?```/g, "");
      expect(prose.split(/\s+/).filter(Boolean).length, folder).toBeGreaterThan(40);
    }
  });

  it("leaves no .mcp.json at the root or in either edition", () => {
    for (const f of [".mcp.json", "plugin/.mcp.json", "plugin-full/.mcp.json"]) expect(fs.existsSync(path.join(root, f)), f).toBe(false);
  });
});

describe("the directory edition, plugin/", () => {
  it("declares nothing that runs on the person's computer", () => {
    for (const k of ["mcpServers", "hooks", "settings", "userConfig", "commands", "agents", "lspServers",
      "monitors", "channels", "experimental", "types", "workflows", "outputStyles"]) expect(dir[k], k).toBeUndefined();
    for (const f of [".mcp.json", "hooks", "bin", "scripts", "monitors", "commands", "agents", "package.json",
      "settings.json", ".npmrc"]) expect(fs.existsSync(path.join(root, "plugin", f)), f).toBe(false);
  });

  it("ships only the file types the directory accepts, and no symlink", () => {
    const files = tracked(walk("plugin"));
    expect(files.filter(f => !/\.(md|json|png)$/.test(f) && path.basename(f) !== "LICENSE")).toEqual([]);
    expect(files.filter(f => fs.lstatSync(path.join(root, f)).isSymbolicLink())).toEqual([]);
  });

  it("never names a credential, a variable, a config file, or the directory's own process", () => {
    // The scan has held plugins for wording like this in skill and README
    // prose (MCP_FORWARDS_CREDENTIAL_ENV), and words about the directory's
    // rules read as a workaround to a reviewer.
    const FORBIDDEN = /\b(tokens?|secrets?|credentials?|passwords?|bearer|api key|env(ironment)? var(iable)?s?|verified|refused|directory edition)\b|\$[A-Za-z_{(]|~\/\.claude\.json/i;
    for (const f of textFiles("plugin")) {
      const hits = readText(f).split("\n").filter(l => FORBIDDEN.test(l));
      expect(hits, f).toEqual([]);
    }
  });
});

describe("the skills", () => {
  const SKILLS = ["plugin-full/skills/walk-author/SKILL.md", "plugin/skills/setup/SKILL.md", "plugin/skills/walk-author/SKILL.md"];

  it("are exactly three files: setup in the directory edition only, walk-author in both", () => {
    // Node's glob joins with the platform separator; compare forward slashes.
    const found = fs.globSync("**/SKILL.md", { cwd: root, exclude: p => p.includes("node_modules") }).map(p => p.split(path.sep).join("/"));
    // The full edition has the server; a setup skill there would add a second one.
    expect(found.sort()).toEqual(SKILLS);
    for (const f of SKILLS) expect(fs.lstatSync(path.join(root, f)).isSymbolicLink(), f).toBe(false);
  });

  it("the full edition's walk-author is byte-identical to the directory edition's", () => {
    const a = fs.readFileSync(path.join(root, "plugin/skills/walk-author/SKILL.md"));
    const b = fs.readFileSync(path.join(root, "plugin-full/skills/walk-author/SKILL.md"));
    expect(a.equals(b), "run: cp plugin/skills/walk-author/SKILL.md plugin-full/skills/walk-author/SKILL.md").toBe(true);
  });

  it("carry only name and description in their frontmatter, the name being the folder's", () => {
    for (const f of SKILLS) {
      const front = readText(f).match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
      const keys = front.split(/\r?\n/).map(l => l.match(/^([A-Za-z0-9_-]+):/)?.[1]).filter(Boolean);
      expect(keys, f).toEqual(["name", "description"]);
      expect(front, f).toMatch(new RegExp(`^name: ${path.basename(path.dirname(f))}$`, "m"));
      expect(front, f).toMatch(/^description: .+/m);
    }
  });

  it("run no command of their own: no ! line, no backtick-!, no tool grant", () => {
    for (const f of SKILLS) {
      const text = readText(f);
      expect(text.split("\n").filter(l => /^\s*!/.test(l) || l.includes("`!")), f).toEqual([]);
      expect(text, f).not.toMatch(/allowed-tools/);
    }
  });

  it("the setup skill asks first and shows the one pinned line", () => {
    const text = readText("plugin/skills/setup/SKILL.md");
    const flat = (s: string) => s.replace(/\s+/g, " ");
    // The first lines name the one place it works, before anything else.
    const opening = flat(text.split("# Setting up sidewalk")[1] ?? "").slice(0, 200);
    expect(opening).toContain("This skill is for Claude Code on the person's own computer.");
    expect(opening).toContain("say that sidewalk needs Claude Code on this computer, and stop.");
    expect(text).toContain(`claude mcp add --scope user sidewalk -- npx -y sidewalk-mcp@${mcpPkg.version}`);
    expect(text).toContain("Run it only after a yes.");
    expect(text).toContain("Shall I run it, or will you?");
    // It looks for the tools before it adds anything, and stops when they are there.
    expect(text).toContain("walk_open");
    expect(flat(text)).toContain("If the tools are there, there is nothing to set up.");
    expect(flat(text)).toContain("Do not call a tool you cannot see to find out.");
    expect(text).toContain("chromewebstore.google.com");
    expect(text).toContain("addons.mozilla.org");
  });

  /**
   * The skill and the MCP server's instructions are the same guidance in two
   * places, and the one place they are easiest to let drift is a sentence added
   * to one of them. The skill is Markdown — reflowed, with backticks round the
   * tool names — so they are not byte-identical and cannot be; what is compared
   * is the sentences, with the wrapping and the backticks taken out.
   *
   * Anything added to either file that a reader is meant to act on belongs in
   * both, and belongs in this list. The deliberate exceptions: the skill's
   * opening pointer to the setup skill (the instructions only reach an agent
   * whose server is connected), and the command after "never print it" plus
   * the `secrets` bullets and the `supersedes` refusal, which only the
   * instructions carry.
   */
  it("says the same sentences as the MCP server's instructions where the two overlap", () => {
    const flat = (s: string) => s.replace(/`/g, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    const guide = flat(readText("packages/sidewalk-mcp/src/instructions.ts"));
    const text = flat(readText("plugin/skills/walk-author/SKILL.md"));
    const BOTH = [
      "viewers is how many panels hold walkd's stream. At 0 nobody is watching: tell the person to open the sidewalk side panel and press Connect. If Connect does not work, the panel's gear shows the command to run and the field to paste into. Never ask the person for that value and never print it.",
      "walk_open returns it, and so does a walk_wait that comes back empty. started: true on walk_open means this session started walkd itself, so the person has seen nothing about it at all.",
      "A verdict's text is the person's words verbatim: quote it, never paraphrase or trim it.",
      "Nothing can push to you.",
      "An info never asks the person for anything: its one button is Dismiss, and a dismiss tells you nothing. A decision is a question; something the person must do is a sequence or look with a pass to press. A card with a verdict is closed: the rest of a half-done sequence is a new card.",
      "Reply only when you have the answer: a holding reply closes the ask and the pane shows it as answered. An ask you can read two ways gets a question whose options are the readings.",
      "The one exception: an empty wait carries open, the ids of the cards still waiting on the person and of the asks still waiting on you; when both are empty the pane has nothing for the person, so add cards or say once in chat what you need, and do not poll in silence.",
      "A card carries every input the person needs: the channel, the key, the file. A step that is yours to do, do before the card goes up.",
    ];
    for (const sentence of BOTH) {
      expect(guide, `instructions.ts is missing: ${sentence}`).toContain(flat(sentence));
      expect(text, `SKILL.md is missing: ${sentence}`).toContain(flat(sentence));
    }
    // The instructions alone name the command, pinned to this release.
    expect(guide).toContain(`The command is npx -y sidewalk-walkd@${mcpPkg.version} token --copy;`);
    // And never the token itself, in either: the agent is told the fact, never
    // handed the secret.
    for (const s of [guide, text]) expect(s).not.toMatch(/[A-Za-z0-9_-]{43}/);
  });
});

describe("every npx line in both editions and in the instructions", () => {
  it("runs an exact sidewalk package at this release", () => {
    const files = [...textFiles("plugin"), ...textFiles("plugin-full"), "packages/sidewalk-mcp/src/instructions.ts"];
    let n = 0;
    for (const f of files) {
      const text = readText(f);
      for (const m of text.matchAll(/npx\s+(?:-y\s+)?([^\s`"';]+)/g)) {
        n++;
        expect(m[1], f).toBe(m[1].startsWith("sidewalk-walkd") ? `sidewalk-walkd@${mcpPkg.version}` : `sidewalk-mcp@${mcpPkg.version}`);
      }
      expect(text, f).not.toMatch(/sidewalk-(mcp|walkd)@(latest|[\^~])/);
    }
    // The setup skill, both READMEs (three lines), instructions.ts. The full
    // manifest's args are held by their own test above.
    expect(n).toBeGreaterThanOrEqual(5);
  });

  it("spells no other version after a package name, in a line or in prose", () => {
    // version.mjs rewrites the files in its own table; a spelling in a file
    // outside it would survive a release unchanged. Same regex as its PIN.
    const PIN = /sidewalk-(mcp|walkd)(@|`? )(\d+\.\d+\.\d+)/g;
    for (const f of [...textFiles("plugin"), ...textFiles("plugin-full")]) {
      for (const m of readText(f).matchAll(PIN)) expect(m[3], `${f}: ${m[0]}`).toBe(mcpPkg.version);
    }
  });
});
