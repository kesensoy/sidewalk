/**
 * The hero's pane wears the extension's own stylesheet. `pane.css` is generated
 * from `packages/extension/src/panel.css` by `pane-css.mjs`; this fails when the
 * two have drifted, and when the scoping would let a panel rule out onto the page.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { TARGET, paneCss } from "./pane-css.mjs";

describe("site/pane.css", () => {
  it("is panel.css as it is now, scoped under .pane", () => {
    expect(fs.readFileSync(TARGET, "utf8")).toBe(paneCss());
  });

  it("scopes every rule under .pane and keeps no @font-face", () => {
    const css = paneCss();
    expect(css).not.toMatch(/@font-face/);
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n").map(l => l.trim())
      .filter(l => l && !l.startsWith("@") && l !== "}" && !/^(from|to)\b/.test(l))
      .map(l => l.slice(0, l.indexOf("{")));
    expect(selectors.length).toBeGreaterThan(50);
    for (const list of selectors) {
      for (const s of list.split(",")) expect(s.trim(), list).toMatch(/^\.pane\b/);
    }
  });

  it("maps the root, html and body to the pane, and drops the boot hold", () => {
    const css = paneCss(":root{--a:1}html{--b:2}body{--c:3}html.booting body{visibility:hidden}*,*::before{box-sizing:border-box}@media (x){:root{--d:4}}");
    expect(css).toContain(".pane{--a:1}");
    expect(css).toContain(".pane{--b:2}");
    expect(css).toContain(".pane{--c:3}");
    expect(css).not.toContain("visibility");
    expect(css).toContain(".pane *,.pane *::before{box-sizing:border-box}");
    expect(css).toContain("@media (x){\n  .pane{--d:4}\n}");
  });
});
