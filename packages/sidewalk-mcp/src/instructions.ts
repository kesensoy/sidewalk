/**
 * What every agent is told when it connects: the MCP initialize handshake's
 * `instructions`, which Claude Code (and other clients) show as server
 * instructions.
 *
 * What belongs here is the loop, and nothing a tool or a result can say. Up to
 * 1.2.2 this was the whole authoring guide, 9,020 characters; Claude Code cuts
 * server instructions at 4,096 (2,048 before v2.1.296), so more than half of it
 * never arrived, and each line added near the top pushed as much off the
 * bottom. Since 1.3.0 each rule lives where the mistake happens: a tool's
 * description, a field's help in the schema, a refusal or a note from
 * `sidewalk-walkd`'s lint, or a `next` line in a result (`ask.ts`). A client
 * that never shows instructions still gets every fact from those.
 *
 * The budget is 2,048 characters, the smallest cap any Claude Code version
 * applied, and the first paragraph stands alone in 512 for a client that keeps
 * only that much. server.test.ts holds both, so a sentence goes in only when
 * one comes out.
 *
 * The walk-author skill (`plugin/skills/walk-author/SKILL.md`, byte-copied to
 * `plugin-full/`) is no longer a copy of this text: it is the longer guide,
 * with bad and good cards that the lint checks. A handful of sentences are
 * shared on purpose, and scripts/plugin.test.ts holds them. The connect command
 * is not here: it rides `next` on walk_open and on an empty wait when viewers
 * is 0, built from the package version at run time.
 */
export const INSTRUCTIONS = `sidewalk: you write cards about a running web app, a person walks them in a browser side panel beside the live site, and their verdicts come back to you as data. The loop is walk_open, walk_add_items, then walk_wait(after: cursor) again and again until walk_close. Nothing can push to you: walk_wait is the only way you hear the person. They read the pane, not your chat. When a result carries next, reply or notes, that is sidewalk saying what the result needs from you: do what it says.

Waiting. Call walk_wait with timeoutMs 0 whenever other work of yours reports back, and with timeoutMs 280000 when nothing else is running. Loop on the returned cursor. An empty wait with cards still open is not news: the person walks at their own pace, so call again and say nothing. An empty wait carries open, the cards still waiting on the person and the asks still waiting on you. When no card is waiting on the person, waiting hears nothing: add cards, close the walk if it is done, or say once in chat what you need and stop calling.

Asks. An ask verdict is the person asking you something. Answer in the pane, with a new info or question item whose supersedes is the asked item's id. Any reply marks the ask answered, so reply only when you have the answer.

Verdicts. text is the person's own words: quote it exactly. An undo takes an answer back: unwind what you built on it and expect a new one.

Cards. The walk_add_items description says how to write one, and each field says what it is for. A card that is wrong in a way sidewalk can check is not added, and the error says why. A card it took but doubts comes back with notes: fix what they name before you wait.

If the walk-author skill is installed, read it before your first walk_add_items. It has examples.`;
