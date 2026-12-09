/**
 * `serve.mjs` and its local-clips option. `/clips/*` goes to the bucket through
 * `_redirects`, as on the deployed site; with `CLIPS` set it is answered from
 * that folder instead, so clips not uploaded yet can be looked at on the page.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startSite } from "./serve.mjs";

let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

describe("serve.mjs clips", () => {
  it("sends /clips/* to the bucket by default", async () => {
    const site = await startSite(0, undefined);
    stop = site.stop;
    const r = await fetch(`${site.url}/clips/go.gif`, { redirect: "manual" });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("https://assets.sidewalk.sh/go.gif");
  });

  it("answers /clips/* from the CLIPS folder when given one, dark ones included, and nothing outside it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clips-"));
    fs.mkdirSync(path.join(dir, "dark"));
    fs.writeFileSync(path.join(dir, "go.gif"), "GIF89a-light");
    fs.writeFileSync(path.join(dir, "dark", "go.gif"), "GIF89a-dark");
    const site = await startSite(0, dir);
    stop = site.stop;
    const light = await fetch(`${site.url}/clips/go.gif`, { redirect: "manual" });
    expect(light.status).toBe(200);
    expect(light.headers.get("content-type")).toBe("image/gif");
    expect(await light.text()).toBe("GIF89a-light");
    expect(await (await fetch(`${site.url}/clips/dark/go.gif`)).text()).toBe("GIF89a-dark");
    expect((await fetch(`${site.url}/clips/none.gif`, { redirect: "manual" })).status).toBe(404);
    expect((await fetch(`${site.url}/clips/%2e%2e/serve.mjs`, { redirect: "manual" })).status).toBe(404);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
