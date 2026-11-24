---
name: walk-author
description: Use before writing a walkthrough for a person to walk in the sidewalk side panel (sidewalk MCP tools walk_open / walk_add_items / walk_wait / walk_read / walk_close). Read it before the first walk_add_items. It shows which kind of card to pick, what a good card looks like next to a bad one, how to wait, and how to read verdicts.
---

# Writing a walk for the sidewalk pane

No `walk_open` among your tools means the sidewalk server is not connected.
Read the setup skill first; nothing below works without it.

The tools carry their own rules. Each tool's description says how to call it
and each field says what it is for. When a result carries `next`, `reply` or
`notes`, that is sidewalk saying what the result needs from you: do what it
says. A card that is wrong in a way sidewalk can check is not added, and the
error says why. This file is the longer guide: the same rules, with examples.

## The loop

`walk_open` once the build is live, with a brief → `walk_add_items` →
`walk_wait(after: cursor)` again and again → `walk_close` with a summary.

- Nothing can push to you. `walk_wait` is the only way you hear the person.
  Call it with `timeoutMs: 0` whenever other work of yours reports back, and
  with `timeoutMs: 280000` when nothing else is running.
- An empty wait with cards still open is not news: the person walks at their
  own pace, so call again and say nothing.
- An empty wait carries `open`: the cards still waiting on the person and the
  asks still waiting on you. When no card is waiting on the person, waiting
  hears nothing. Add cards, close the walk if it is done, or say once in chat
  what you need and stop calling.
- The person is reading the pane, not your chat.
- Add cards as work lands. One walk per build.

## Pick the kind by what the person must do

| The person must | Kind | Buttons |
|---|---|---|
| judge one thing on one page | `look` | pass, issue, skip, ask |
| do several things in order on one page | `sequence` | a tick per step, then one verdict |
| decide, or do something away from the page | `question` | one per option |
| know something | `info` | Dismiss, and a dismiss tells you nothing |

An `info` asks for nothing, because nothing comes back from it.

Bad, a request in a note:

```json
{"kind":"info","id":"deploy-word","owner":"agent","title":"Deploy is waiting","body":"Say deploy the site in chat and I try once more."}
```

Good, the same request as a card with a button that wakes you:

```json
{"kind":"question","id":"deploy-word","owner":"agent","group":"Site","title":"The site deploy needs your word. Type \"deploy the site\" in my chat, then press Done.","options":["Done","Not now"]}
```

A `question` is a title and 2–4 options, the one you recommend first. That is
the whole card for anything the person can answer in ten seconds. The sheet
fields (`eli5`, `proposal`, `why`, `downsides`, `facts`, `recommendation`,
`costIfWrong`) are for a big decision, and each one you fill needs a reason.
Investigate before asking; `facts` is where that work goes.

## One card, one page

Go opens the card's url and nothing else. Every step on the card happens on
that page. A step never sends the person to another page. A path across pages
is one card per page, in one group; cards in a group keep the order you add
them. A step outside the browser (an app, a phone) says so in the step.

Bad, three pages on one card:

```json
{"kind":"sequence","id":"publish","owner":"agent","title":"Accept, publish, check","url":"https://app.example/admin/queue","steps":[{"do":"Open /shows/edc-2012 and note the date.","see":"June 10th."},{"do":"Go to /admin/publish and press Publish.","see":"Version 2 is live."}]}
```

Good, one card per page, in one group:

```json
[{"kind":"look","id":"publish-1","owner":"agent","group":"Publish test","title":"The date before","url":"https://app.example/shows/edc-2012","do":"Read the date line.","see":"June 10th.","pass":"It says June 10th."},
 {"kind":"sequence","id":"publish-2","owner":"agent","group":"Publish test","title":"Preview, then publish","url":"https://app.example/admin/publish","steps":[{"do":"Press Preview.","see":"It lists EDC Vegas."},{"do":"Press Publish.","see":"Version 2 is live."}]}]
```

Use a `sequence` for press, then try, then try again on one page: a lock that
is set, tested, cleared. Several looks for one path on one page should be one
sequence. The verdict's `steps` says which steps were ticked, so an issue
says where it broke. A card with a verdict is closed: the rest of a half-done
sequence is a new card.

## Groups and the brief

`group` is the feature a card belongs to. The pane puts the newest group on
top, so the first group you add sinks as more land. Nothing you name a group
changes that.

The brief is two or three sentences the person reads first, under the walk's
title: what this build is and what to know before starting. It never moves,
so "read this first" goes there and never in a leading info card. Name groups
in it. Positions go stale.

Bad: `The first cards are just looking; the last one is a scripted test.`

Good: `The Reading group is just looking. The Reviewer test group is a scripted test that gets rolled back.`

## Writing a card

- A card carries every input the person needs: the channel, the key, the
  file. A step that is yours to do, do before the card goes up.
- Plain words, written for the person: what they do, what they should see,
  what makes it a pass. No finding codes, no internal names. One idea per
  line.
- `url` is the exact page the card lives on.
- `expect` says what must be true of the page before the card shows: a `url`
  regex, a `present` css selector, or a `text` selector that equals or
  contains a string. When one fails the pane files a `blocked` verdict
  naming it and keeps the card off the screen. Use it for "signed in" and
  "the new build is the one loaded", so a page that is not ready never
  reaches the person.
- `target` (`{ text }` / `{ css }` / `{ walkId }`) outlines the thing to
  look at after Go.
- `walk_withdraw` is for a card that was wrong or is no longer needed, not
  for a page that is not ready.

## Asks

An `ask` verdict is the person asking you something. Answer in the pane: a
new `info` or `question` item, in the same group, with `supersedes` set to
the asked item's id. Any reply marks the ask answered and the pane shows it
that way, so reply only when you have the answer. An ask you can read two
ways gets a `question` whose options are the readings. Withdrawing a reply
opens the ask again.

Bad, a reply that answers nothing:

```json
{"kind":"info","id":"lock-1-reply","owner":"agent","group":"Channel lock","supersedes":"lock-1","title":"Listening","body":"Put the idea in your next verdict and I fold it in."}
```

Good, the answer, sent once you know it:

```json
{"kind":"info","id":"lock-1-answer","owner":"agent","group":"Channel lock","supersedes":"lock-1","title":"Locks and direct messages","body":"No. A lock covers the channel only. Direct messages between its members still send."}
```

## Is anybody watching

`viewers` is how many panels hold walkd's stream. `walk_open` returns it, and
so does a `walk_wait` that comes back empty. At 0 nobody is watching: tell
the person to open the sidewalk side panel and press Connect. If Connect does
not work, the panel's gear shows the command to run and the field to paste
into. Never ask the person for that value and never print it.

## Reading verdicts

- `text` is the person's own words: quote it exactly.
- Kinds: `pass`, `pass-note`, `issue`, `skip`, `decision` (with `option`),
  `dismiss`, `ask`, `undo`, `blocked` (the pane's own, not the person's
  words).
- A verdict reaches you about 10 seconds after the person files it, their
  time to take it back for free.
- `undo`: the person took an answer back. `retracts` is the seq of the
  verdict it takes back. Unwind what you built on it and expect a new answer
  on the same item.
- `issue` verdicts carry `screenshotPath` (a file you can read), the page
  `url`, `buildId` when an expect read one, and the last 20 console errors
  and warnings.
- `screenshotError` starting `off:` means the person has screenshots turned
  down in the pane's settings, not that capture failed.
- The latest verdict on an item that is not `blocked` is the one that counts.
