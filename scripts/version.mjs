#!/usr/bin/env node
// One version number, every place it is spelled: the three package.json
// versions (and the internal pins between them), the extension's manifest, the
// two Claude Code plugin manifests (plugin/ is the directory's skills-only
// edition, plugin-full/ the marketplace's, with the MCP entry), and the text
// files in TEXT_PINS, which name a published package as `sidewalk-mcp@X.Y.Z` or
// `sidewalk-walkd@X.Y.Z` (or spell the version after the name in prose), so a
// plugin install or a pasted line can never ask the registry for a version
// this release did not ship. Exact, never a range: npx reuses any cached
// version that satisfies a range without asking the registry, so a caret would
// not carry patches either. The daemon and the MCP server read theirs from
// package.json at runtime. The root README.md and site/ stay unpinned on
// purpose: they float to latest, and a pinned README goes stale between
// releases.
// `check` is run by `npm test`; `set` is the release edit. Neither touches the
// lockfile — run `npx -y npm@11 install --package-lock-only` after `set`.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const PACKAGES = ["packages/walkd", "packages/sidewalk-mcp", "packages/extension"];
const INTERNAL = ["sidewalk-walkd", "sidewalk-mcp"];
const MANIFEST = "packages/extension/manifest.json";
/** plugin.json manifests: the "version" field. */
const MANIFESTS = ["plugin/.claude-plugin/plugin.json", "plugin-full/.claude-plugin/plugin.json"];
/**
 * Text files that spell a published package with an exact version, and the
 * fewest such spellings each must carry. A file with fewer is reported as a
 * missing pin, so deleting one fails the check instead of passing it. The two
 * walk-author copies carry none today (the skill points at the panel's gear);
 * they are listed so a pin added there is held too.
 */
const TEXT_PINS = [
  ["plugin-full/.claude-plugin/plugin.json", 1],    // mcpServers args: sidewalk-mcp@X
  ["plugin/skills/setup/SKILL.md", 2],              // the claude mcp add line, and "sidewalk-mcp X" in the ask
  ["plugin/skills/walk-author/SKILL.md", 0],
  ["plugin-full/skills/walk-author/SKILL.md", 0],   // the byte copy
  ["plugin/README.md", 2],                          // the claude mcp add line, and "`sidewalk-mcp` X"
  ["plugin-full/README.md", 2],                     // the server's npx line, and the token line
  // Not packages/sidewalk-mcp/src/instructions.ts since 1.3.0: the token line
  // rides walk_open's `next` and is built from the package version at run time.
];
/** `sidewalk-mcp@1.2.3`, or the version after the name in prose: `sidewalk-mcp 1.2.3`, "`sidewalk-mcp` 1.2.3". */
const PIN = /sidewalk-(mcp|walkd)(@|`? )(\d+\.\d+\.\d+)/g;
const SEMVER = /^\d+\.\d+\.\d+$/;

const readText = f => fs.readFileSync(path.join(root, f), "utf8");
const readJson = f => JSON.parse(readText(f));

/** Every spelling of the version, as [where, value]. */
function spellings() {
  const out = [];
  for (const p of PACKAGES) {
    const pkg = readJson(`${p}/package.json`);
    out.push([`${p}/package.json version`, pkg.version]);
    for (const name of INTERNAL) if (pkg.dependencies?.[name]) out.push([`${p}/package.json dependencies.${name}`, pkg.dependencies[name]]);
  }
  out.push([`${MANIFEST} version`, readJson(MANIFEST).version]);
  for (const f of MANIFESTS) out.push([`${f} version`, readJson(f).version]);
  // A pin the regex cannot find is reported as missing rather than skipped, so
  // deleting the pin fails the check instead of passing it.
  for (const [f, min] of TEXT_PINS) {
    const found = [...readText(f).matchAll(PIN)];
    for (const m of found) out.push([`${f} ${m[0]}`, m[3]]);
    for (let i = found.length; i < min; i++) out.push([`${f} pin ${i + 1} of ${min}`, "(no sidewalk-*@ pin)"]);
  }
  return out;
}

function check() {
  const all = spellings();
  const distinct = [...new Set(all.map(([, v]) => v))];
  if (distinct.length === 1) { console.log(`version ${distinct[0]} in ${all.length} places`); return 0; }
  console.error("version: the files disagree");
  for (const [where, v] of all) console.error(`  ${v}\t${where}`);
  return 1;
}

/** Rewrite in place with a regex, so each file keeps its own formatting. */
function set(next) {
  if (!SEMVER.test(next)) { console.error(`version: ${next} is not X.Y.Z`); return 2; }
  for (const p of PACKAGES) {
    const f = path.join(root, p, "package.json");
    let s = fs.readFileSync(f, "utf8");
    s = s.replace(/("version":\s*")[^"]+(")/, `$1${next}$2`);
    // Inside the dependencies object only. A package's own name is spelled
    // elsewhere too — `"bin": { "walkd": "bin/walkd.js" }` comes first in the
    // file — and a bare replace would turn the CLI's path into a version.
    s = s.replace(/("dependencies"\s*:\s*\{)([^}]*)(\})/, (_all, head, deps, tail) => {
      for (const name of INTERNAL) deps = deps.replace(new RegExp(`("${name}":\\s*")[^"]+(")`), `$1${next}$2`);
      return head + deps + tail;
    });
    fs.writeFileSync(f, s);
  }
  const m = path.join(root, MANIFEST);
  fs.writeFileSync(m, fs.readFileSync(m, "utf8").replace(/("version":\s*")[^"]+(")/, `$1${next}$2`));
  for (const f of MANIFESTS) {
    const g = path.join(root, f);
    fs.writeFileSync(g, fs.readFileSync(g, "utf8").replace(/("version":\s*")[^"]+(")/, `$1${next}$2`));
  }
  for (const [f] of TEXT_PINS) {
    const g = path.join(root, f);
    fs.writeFileSync(g, fs.readFileSync(g, "utf8").replace(PIN, (_m, name, sep) => `sidewalk-${name}${sep}${next}`));
  }
  console.log(`version ${next}; now: npx -y npm@11 install --package-lock-only`);
  return check();
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "check") process.exit(check());
else if (cmd === "set" && arg) process.exit(set(arg));
else { console.error("usage: node scripts/version.mjs check | set X.Y.Z"); process.exit(2); }
