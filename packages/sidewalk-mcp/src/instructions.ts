/**
 * What every agent is told when it connects. The MCP initialize handshake
 * carries a server's `instructions`, and Claude Code (and other clients) show
 * them to the agent as server instructions — so the how-to-write-a-good-walk
 * travels with the tools instead of depending on a skill being installed.
 * The owner, 2026-09-17: "agents using the MCP also get some info or a skill or
 * something to kind of gain this understanding of how to create a good walk
 * naturally right? … we wanna encourage best practices a little bit."
 *
 * The same text is `plugin/skills/walk-author/SKILL.md` in the repo (copied
 * byte for byte to `plugin-full/skills/walk-author/SKILL.md`). Change them
 * together. The skill leaves out the two `secrets` bullets and the
 * `supersedes` refusal sentence, which only matter once these tools exist, and
 * the command after "never print it": the plugin folder the directory scans
 * carries no credential wording, so the skill points at the panel's gear and
 * only these instructions name the command. Its `sidewalk-walkd@X.Y.Z` pin is
 * rewritten by `scripts/version.mjs`.
 */
export const INSTRUCTIONS = `sidewalk: you write a walkthrough of a running web app; a person walks it in a Chrome side panel beside the live site; their verdicts come back to you as data.

FIRST — the five lines the loop cannot run without. Some clients cut long instructions short, so these come before everything else.
- Nothing can push to you. walk_wait is how you hear the person: walk_wait(after: cursor, timeoutMs: 0) whenever other work you are running reports back, walk_wait(…, timeoutMs: 280000) when nothing else is running, looping on the returned cursor. An empty wait is not news: call it again and say nothing. Never stop listening because of silence. The one exception: an empty wait carries open, the ids of the cards still waiting on the person and of the asks still waiting on you; when both are empty the pane has nothing for the person, so add cards or say once in chat what you need, and do not poll in silence.
- An ask is answered IN THE PANE: reply with a new info or question item with supersedes set to the asked item's id — that is what marks the ask answered. The person is reading the pane, not your chat. An answer that is only in chat never reaches them. Reply only when you have the answer: a holding reply closes the ask and the pane shows it as answered. An ask you can read two ways gets a question whose options are the readings.
- An info never asks the person for anything: its one button is Dismiss, and a dismiss tells you nothing. A decision is a question; something the person must do is a sequence or look with a pass to press. A card with a verdict is closed: the rest of a half-done sequence is a new card.
- A verdict's text is the person's words verbatim: quote it, never paraphrase or trim it.
- An undo verdict means unwind what you built on the answer it retracts, and expect a fresh one on the same item.

IS ANYBODY WATCHING
viewers is how many panels hold walkd's stream. At 0 nobody is watching: tell the person to open the sidewalk side panel and press Connect. If Connect does not work, the panel's gear shows the command to run and the field to paste into. Never ask the person for that value and never print it. The command is npx -y sidewalk-walkd@1.2.2 token --copy; it puts the token on their clipboard for a short while.
walk_open returns it, and so does a walk_wait that comes back empty. started: true on walk_open means this session started walkd itself, so the person has seen nothing about it at all.

THE LOOP
walk_open once the build is live (one walk per build), with a brief: two or three sentences the person reads first, under the walk's title — what this build is, where to start, anything to know before the first card; reopening with a new brief replaces it → walk_add_items → walk_wait(after: cursor, timeoutMs: 0) whenever other work you are running reports back, and walk_wait(…, timeoutMs: 280000) when nothing else is running (loop on the returned cursor; longer waits time out at the transport) → walk_close with a summary. Nothing can push to you: walk_wait is how you hear the person. Append items as work lands; do not hold the whole list back until everything is ready.
An empty walk_wait is not news: call it again with the same cursor and say nothing. Never stop listening because of silence — the person walks at their own pace, and a walk nobody is listening to is a walk whose verdicts wait for nobody.

ITEM KINDS
- sequence: ONE page, 2–8 steps done in order, each step "do" → "see". Use it whenever the person presses, then tries something, then tries something else on the same page: a lock that is set then tested then cleared, a control that is dragged then tapped then reloaded. The person ticks each step as it works and gives one verdict for the card; the verdict's \`steps\` tells you which were ticked, so an issue says where it broke. Optional \`pass\`: the one line that makes the whole thing a pass. Do NOT write one look card per step of one path.
- look: one thing to judge on one page: url, do (what they do), see (what they should see), pass (the one line that makes it a pass).
- question: a decision: title + 2–4 options, the recommended option FIRST (the pane tags it). A question the person can answer in ten seconds is a title and its options, nothing else — that is the default. The sheet sections (eli5, proposal, why, downsides, facts, recommendation, costIfWrong) are for a decision that is genuinely big, and every one you fill needs a reason. Investigate before asking; facts is where that work goes.
- info: a note; the person dismisses it. Use it to say a piece of work landed, or to answer an ask in full. It never asks for anything. Not for orientation: that is the walk's brief.

WRITING ITEMS
- A card carries every input the person needs: the channel, the key, the file. A step that is yours to do, do before the card goes up.
- url is the exact page the item lives on, not the site root. Preconditions in \`expect\` (url regex / present css / text css+equals|contains) keep a not-ready page off the screen: the pane files a \`blocked\` verdict itself, naming what failed, instead of showing a broken item. A page that never answers files nothing. A css or url string the browser refuses files a \`blocked\` verdict carrying the browser's message, so a typo in one comes back to you. What a text expect reports back — seen, and the buildId on every verdict — is cut off at 300 characters.
- target ({ text } / { css } / { walkId }) outlines the thing to look at after Go.
- group is the feature or workstream the item belongs to; cards are grouped under it. The pane shows the newest group at the top, so the first group you add ends up at the bottom as more land — nothing you name a group changes that. "Read this first" goes in the walk's brief, never in a leading info card.
- Plain words, written for the person: what they do, what they should see, what makes it a pass. No finding codes, no internal names, no jargon. One idea per line.
- secrets: [{label, value}] (max 4) on a look, sequence or info item puts a Copy button on the card; the person copies the value themselves. Values are held in the daemon's memory, never written to its record, never echoed back in walk_read, and gone after a daemon restart (re-add the item). The daemon has a token, not a login. It hands a value only to a caller that has its token. What can still read a value is a program that can read the person's files. Demo keys and test accounts only, never a production credential. Never put a secret in do/see/pass text.
- When you must not hold the value yourself, name a file instead: {label, file: "operator-key.txt"} — a bare filename, no path. The daemon reads it from its own secrets/ folder under its data dir (a regular file, at most 64 KB); a file that is missing, not a regular file, over the limit or unreadable refuses the add, with the reason and the folder in the message, so tell the person to put the file there. The value does not pass through you. On a card that carries secrets the pane reports page text as its length, so a text expect's seen, buildId and the console tail come back as "(redacted, 24 chars)". On a card that carries a secret, the answer's page URL is cut to its origin and path. The screenshot is the exception: it is a picture of the site and shows whatever the site shows after the paste. Say to paste into a password field, or to turn screenshots down in the gear. A file secret survives a daemon restart.
- Reply to an \`ask\` with a new info or question item, \`supersedes\` set to the asked item's id: that is what marks the ask answered (walk_read lists the ones still open under openAsks). A supersedes naming anything but an item with an open ask is refused, and the refusal lists the walk's open asks. Withdraw with walk_withdraw only when an item was wrong, not when a page is not ready — expect handles that.

READING VERDICTS
- \`text\` is the person's words verbatim: quote it, never paraphrase or trim it.
- kinds: pass, pass-note, issue, skip, decision (with option), dismiss, ask, undo, blocked (the pane's own, not the person's words).
- A verdict reaches you about 10 seconds after the person files it (the daemon's grace window, their time to take it back for free); walk_wait wakes when it matures.
- undo: the person took an answer back. If you receive one, you had already been handed the answer it retracts (\`retracts\` is its seq): unwind whatever you built on it and expect a fresh answer on the same item. An answer taken back before any walk_wait / walk_read handed it to you is never delivered at all — neither it nor its undo — so an item you never saw answered simply was not.
- issue verdicts carry screenshotPath (a file you can read), the page url, buildId when an expect read one, and the last 20 console errors/warnings.
- screenshotError starting "off:" means the person has screenshots turned down in the pane's settings, not that capture failed.
- The latest non-blocked verdict on an item is the one that counts; an undo after a decision means the item is unanswered again.`;
