# sidewalk

Walk what your agent built, in a side panel. Your agent writes a checklist of
cards; you walk the cards in a Chrome or Firefox side panel beside the live
site; each verdict goes back to the agent as data: your words, a screenshot,
the console tail and the page address.

This plugin runs nothing. It adds two skills to Claude Code:

- `setup` — how Claude tells that the sidewalk server is not connected, asks
  you, and adds it with

  ```
  claude mcp add --scope user sidewalk -- npx -y sidewalk-mcp@1.2.1
  ```

  Claude runs that only after you say yes, or you run it yourself. It adds one
  user-scope entry to Claude Code's MCP servers. The next session fetches
  `sidewalk-mcp` 1.2.1 from npm and runs it on your machine; the server talks
  only to walkd, a small daemon it starts on `127.0.0.1:8760`, which keeps
  walks under your user folder. `claude mcp remove sidewalk --scope user`
  takes it out again. Node 22 or newer.
- `walk-author` — how to write a walk a person can follow, and how to wait
  for and read their verdicts.

The side panel is a browser extension, installed separately from the
[Chrome Web Store](https://chromewebstore.google.com/detail/sidewalk/fiibejlikopcaplomihaegmbanhjjmed)
or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/sidewalk/).
Open it and press Connect.

The same plugin with the server already in it is on the repository's own
marketplace:

```
claude plugin marketplace add kesensoy/sidewalk
claude plugin install sidewalk@sidewalk
```

No account, no cloud. Everything runs on your machine. The daemon and the
server are open source at
[github.com/kesensoy/sidewalk](https://github.com/kesensoy/sidewalk), and
[sidewalk.sh](https://sidewalk.sh) shows the loop.
