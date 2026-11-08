---
name: setup
description: Use when someone asks to set up or install sidewalk, or when a walk is wanted and this session has no walk_open, walk_add_items, walk_wait, walk_read or walk_close tool — how to tell, what to ask the person, and the one command that adds the sidewalk server to Claude Code, run only after they say yes.
---

# Setting up sidewalk

This skill is for Claude Code on the person's own computer. In another Claude
app, say that sidewalk needs Claude Code on this computer, and stop.

sidewalk is two things this plugin does not carry: a local MCP server,
`sidewalk-mcp`, which gives you the walk tools and starts the walk daemon,
and a browser side panel the person walks in. This skill gets both in place,
with the person's yes at each step.

## Is it already there

Look at the tools you have. The server is connected when `walk_open`,
`walk_add_items`, `walk_wait`, `walk_read`, `walk_withdraw` and `walk_close`
are among them. If none is, it is not connected. The plugin being installed
says nothing about it: this plugin adds no server. Do not call a tool you
cannot see to find out.

If the tools are there, there is nothing to set up. Read the walk-author
skill next.

## Ask, then add the server

Needs Node 22 or newer on this computer. Say what you would run and what it
does, then wait:

> I would add the sidewalk server to Claude Code with
> `claude mcp add --scope user sidewalk -- npx -y sidewalk-mcp@1.2.2`.
> It adds one entry to your Claude Code servers, for your user. The next
> session fetches sidewalk-mcp 1.2.2 from npm and runs it here; it talks only
> to walkd, a small daemon it starts on 127.0.0.1:8760, which keeps walks
> under your user folder. `claude mcp remove sidewalk --scope user` takes it
> out again. Shall I run it, or will you?

Run it only after a yes. If they would rather run it, give them the line and
wait for them to say it is done.

A session that was open when the entry was written does not have the tools
yet. Tell the person to start a new session, or to open `/mcp` and reconnect
sidewalk. When `/mcp` lists sidewalk as connected, the walk tools are here.

## The panel

The person installs it from the
[Chrome Web Store](https://chromewebstore.google.com/detail/sidewalk/fiibejlikopcaplomihaegmbanhjjmed)
or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/sidewalk/),
opens the side panel and presses Connect; the browser asks once whether the
panel may talk to walkd. If Connect does not work, the panel's gear shows
the command to run and the field to paste into. Never ask the person for
that value and never print it.

With the server connected and the panel open, read the walk-author skill.
