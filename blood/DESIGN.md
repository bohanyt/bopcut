# Design of the new editor

What the Blood editor is built on, and where the plan is most likely to fail. Decisions first; each has its reason, its cost and what was turned down. Numbers are from trials on one laptop with integrated graphics, headless Chrome 159 and Node, against Blood 0.0.25. Sizes of the old editor are from its `main` at the end of December 2026.

## The decisions in short

1. **Edits are the one currency.** A change is a `Step`: a list of edits with a writer, a base revision and a label, with a JSON form. The interface, the server, agents, undo, the save journal and crash recovery all use it.
2. **The server orders the steps.** It runs the same Blood rules as the page, from the same wasm file. Tabs and agents propose steps; nobody else writes the project file.
3. **`project` changes now:** edits name things by id, lists change one item at a time, a setting can say what it replaces, and undo is per writer. As built, two writers break it in five ways (proof 2).
4. **A trap ends the module, never the work.** The steps since the last save live outside wasm. After a trap the page starts a new module, opens the saved text and plays them again (proof 1).
5. **Blood decides, the browser draws text.** The timeline and other dense surfaces are drawn on a canvas. Every text a person reads or types is real page text. Blood never adds up letter widths (proof 3).
6. **One video path.** `picture` answers what a frame shows, as data. One JavaScript player draws it with WebGPU, for the preview and the export. The shaders are written new.
7. **Engines stay JavaScript:** video decode and encode, WebGPU calls, sound output, 3D, the speech and cutout models. "Written in Blood" means the rules and the interface, not every engine.
8. **Formats 1 to 30 are not converted** until one such file is found. None can be on disk: the fork began at format 31.
9. **The gate is in two tiers.** Daily editing must be equal before the new page replaces the old one. The long tail moves after, or the old `main` has to stop growing. This differs from the plan as given; see 7.1.

## 1. The project, undo and several writers

### What is right in `project` and stays

A typed project that keeps every unknown field, edits that return their exact reverse, a cost of one clip per edit (142 ns on 3,000 clips), `changed` stamps for the view, and no editing rules inside. 199 real files open and save byte for byte.

### What is wrong for more than one writer

Proof 2 ran five cases on the package as committed, in Blood's VM. All five end wrong:

| Case | What happens |
|---|---|
| A person adds a note, an agent adds one before it, the person presses Undo | The agent's note goes, the person's stays. Notes go by index. |
| A person deletes a clip, somebody else deletes two more on that track, Undo | Refused with `NoPlace`. The step is already popped: no undo, no redo, the clip is gone. |
| An agent makes a draft for the second overlay track, a person adds a track above, the draft arrives | The clip lands on another track. Tracks go by position. |
| A person adds an effect, an agent adds another to the same clip, Undo | Both effects go. Effects change as one whole list. |
| An edit made for an older state arrives late | It applies with no sign that anything changed in between. |

### Decision: change `project` now (built: `step.blood`, `log.blood`, `client.blood`)

- **Ids, not places.** An edit names its track, clip, note, effect, mask and keyframe by id. Where a new thing goes in its list is a wish (the id it goes before, or an index as a hint); when that place is gone it goes to the end and is never refused for it. The file keeps clips in any order, so this loses nothing.
- **Notes without an id** get a key in memory when the file opens. The file is not changed for it.
- **Lists change one item at a time:** one effect, mask, keyframe or link. Settings already do.
- **A step says what it replaces.** `Step { writer, seq, base, label, mode, origin, edits, back }`: `back` holds, for each edit, the edit that takes it back as the writer saw it (the old name, the removed clip). That is the `was` of the first draft, with no second vocabulary: the log applies an edit, gets its own reverse, and compares the two without their place wishes.
- **Conflicts are judged per field or per thing that is gone, never by revision.** `base` only helps to say who changed something since. A writer is never stopped because another one edits something else.
- **Strict or forced.** Strict: a field that is not what `back` says refuses the step, with the field's name, the writer in the way and the value there now. Forced: the step is applied and the answer names what it wrote over. A thing that is gone refuses the step in both modes, and a step is applied whole or not at all in both: the page takes its own version back and tells the person. Two tabs of one person are two forced writers: the last one wins and is told.
- **Undo is a step of its writer** that does `back` and says it replaces the step's edits. So another writer's later change makes a strict undo refuse, with the reason, and the step stays in the history. The person can undo by force, or pass over it: older steps are then reachable, and the passed step stays done, in its place, and comes again when nothing else is left. A person goes back and forth in what happened, not only in what they did: their history also takes in the steps of the agents, in the log's order, and what an agent did in one call is one step of it. Such a step is always taken back strictly, so that nobody's later change is lost. Another person's steps stay theirs. After a forced step wrote over somebody's change, undoing it puts that change back, and that writer's own undo is exact again.
- **A removed clip returns with its track.** The reverse of a removal carries the track without its clips and where it was. When the track is gone the undo brings it back; taking that back takes the track too.
- **Clips of one track stay apart, and the log sees to it.** Field by field two writers can both be right and still end on each other: two tabs cut one clip at different times, or move different clips to one free place. The log refuses the step that would leave a clip it placed on a clip it did not lie on before, in both modes, with the name of the other clip and of its writer. The second tab is told and cuts again, now on what is there.
- **A drag is an open step:** it stays in its tab, follows other writers' steps while it is open, and is sent as one step when it ends. When its clip is deleted meanwhile it ends refused, and the person is told.
- **JSON under a format number** (`"v":1`), frozen: `NOTES.md` has it field by field. A record inside an edit is written as the file writes it, plus one marker (`"~tail"`) before the fields its file does not have, so that every writer holds the record exactly as its maker does and saves the same bytes after any later edit.
- **Every edit is read back from its JSON before it is applied,** also by its maker. So what a file can't hold (a time past 2^53 − 1, a setting that is no JSON, a scene with one clip id twice) is refused before it reaches the project, and no writer holds another form than the others.

Cost, measured in the VM on 3,000 clips: one edit and its undo take under 3,000 steps as before; written and read as JSON, 20,000 to 40,000, and at most 40 allocations either way. Neither grows with the project. Each step of another writer makes a page apply its unanswered steps again, so a page with many of those pays for each: bench that natively (see `NOTES.md`).

Turned down: a CRDT (the file form and exact undo get hard, and the gain over a local server is nothing); a lock where only one writer edits (today's rule for tabs; agents would wait while a person works, which the feature list promises they do not); merging whole files on save (loses work, cannot undo); a `was` value beside each edit (a second vocabulary, and nothing it says that the reverse edit does not).

### Decision: the server orders the steps (built: `server/`)

The server keeps each open project in memory, in the same `core` wasm the page runs. A writer sends a step. The server applies it and answers its number, or the refusal. Accepted steps go to a log beside the project file and to the other writers. The server alone writes the file, whole, by rename.

- **On the disk first.** A step's record is in the log, and waited for, before its writer gets the answer and before anybody else gets the step. So a server that stops at any moment has lost nothing it answered, and no writer is ever ahead of it.
- **The log on disk is the calls,** as the journal is: what was proposed, in its order. Played into a new module it gives the same project, the same numbers and the same refusals.
- **A save can't tear.** The new text and a new log that names it by its hash are written beside the old ones, then renamed, the text first. After a stop there is the old text with the old log or the new text with the new one. Stopped at each of the 20 writes and renames of a piece of work, before, half-way and after (60 stops): every answered step was there again, and the file was a whole project each time.
- **A full disk loses nothing.** Steps wait in memory and with their writers, everybody is told the reason in words, and the write is tried again with longer and longer waits.
- **No polling.** A writer listens on one open answer; nothing crosses while nothing happens. The server has a timer only while it owes something: a save after the last step, a write that failed, a project nobody listens to any more.
- **One server for one folder of projects.** A second one on the same folder would lose steps. The server we have is one process; when that changes, it needs a lock.

- **The person never waits.** The page applies its own step at once. When the answer differs (somebody was first), it takes its unanswered steps back, applies the server's, and applies its own again.
- **A person's step is forced; an agent's is strict.** An agent that meets a field a person changed is refused and told what changed and what is there now. That is today's promise that an agent never pushes a person's edit away. A person who writes over an agent's change is told so.
- **A step has an id: its writer and that writer's count.** A step that is sent twice is taken once, and a gap in the counts is asked for again. So sending again after a lost connection, a reload or a crash is always safe.
- **The log and the journal shrink with every save, by number:** a save holds the project as of step N, and the steps up to N are let go.
- **Page and server must run the same build.** They compare the hash of `core.wasm` on connect. A page with another build first puts its unanswered steps into the browser's storage, outside wasm, then reloads and sends them again. So an update while somebody edits loses nothing.

Cost: a round trip to the local server for every step (under a millisecond), and one more copy of the open project in memory. Turned down: the page as the owner of the project, as today. Agents then need an open tab or a hidden browser to change anything, and two tabs need a lock.

## 2. Module borders

### Wasm modules

| Module | Packages | Runs |
|---|---|---|
| `core.wasm` | `tempo`, `project`, `timeline`, `picture`, later the agents' operations and checks | In the server; in the export worker |
| `editor.wasm` | all of `core`, plus `editor` and the toolkit | The page's main thread |

`editor.wasm` links `core` in instead of talking to a second module: the timeline reads thousands of clips each frame, and two modules share no memory. The price is that a trap in drawing code ends the module that holds the project. The journal pays for that (below).

**No imports.** Both trial modules import nothing; keep it so. A module takes bytes and answers bytes. Everything the browser does is asked for in the answer, never called.

### The journal, and what a trap does (built: `core/`, `web/host/`)

Proof 1: after one trap inside a call, every later call on that project traps too (`unreachable`). The module itself still opens another project. Blood checks arithmetic and indexes, so a mistake that would be one failed handler in JavaScript ends the module here.

- **One way in.** A module takes a call as bytes and answers bytes, under a format number: one line of JSON, then bytes that pass as they are. The same calls serve the page (a writer), the server (the log) and a tool. Nothing a caller sends may trap, and the same calls in the same order give the same answers.
- **The journal is the calls.** The host keeps the call that opened the project and every call since that changed it, as bytes, outside wasm. Played into a new module they give the project back with its undo history and the steps that wait for the server. The first draft kept "the text and the steps since"; calls are simpler and also bring back a drag that was open.
- **It shrinks.** A page cuts its journal when none of its steps waits for the server: the text as it is, the counts and the history become the new start. The server cuts its journal by number with every stored save, as the log does.
- **On a trap:** read the trap record (kind, expression, function), write the crash file, start a new module, play the journal, and tell the person in one line.
- **What is left out.** A call of the person that trapped while it was applied, and only that one. A step the server accepted is never left out: when the page traps on one, it takes the server's text instead of its own, keeps its history, and its own unanswered steps wait again and are sent again under the same ids. A step that traps in the server is refused there and counts as answered. A trap in drawing or in a read leaves out nothing.
- **One edge is left.** When the server refused a step while its page could not hear it (the page was loading again), the step stays in that page's history. Its undo is then refused with the reason, and the person can pass over it.
- **The crash file** is the build's hash, the record, the journal and the call that trapped. A script turns it into a test that plays the same calls in the compiler's VM. It holds the person's project and stays on their computer.

### What stays in JavaScript

| Stays | Why |
|---|---|
| Video and sound decode, encode and containers | WebCodecs and a container library; wasm cannot reach them |
| WebGPU calls, shaders | Only JavaScript can call the device |
| Sound output and effects while playing | The audio thread; `picture` says which clips sound, how loud and through which effects |
| 3D: models, scenes, characters, block buildings | A 3D library, with about 12,000 lines of our own code on it plus the acting code. Moving it to Blood changes nothing a person sees and cannot remove the library |
| Speech and cutout models, Lottie | Their own runtimes |
| The server's fetching, storage, keys and agent transport | Not editing rules, and not OpenCut's |

Workers: export (its own `core`, an offscreen canvas, the encoder); decode, thumbnails and waveforms; the models. The main thread steps `editor.wasm` and shows the preview.

### How data crosses

- **Steps and messages:** JSON, small, logged, readable by an agent.
- **Draw lists and frame answers:** flat arrays in wasm memory that JavaScript reads in place, valid until the next call, with a format number at the head.
- **Media never enters wasm.** Blood knows a file by id and facts (length, size, rate). Pixels stay in JavaScript and on the graphics card.
- **Long lists:** the page asks for what is in view. `timeline` keeps an index of each track by start time, beside the project, never in the file.

### Memory

- Opening takes about 13 times the file in wasm memory at its peak: 4.7 MB of text made 69 MB, 15.8 MB made 219 MB, 49.7 MB made 723 MB. Wasm memory never shrinks, and 32-bit wasm ends at 4 GB.
- The runtime grows memory in small steps, and the browser pays for each. A 15.8 MB file opened in 4.0 s; with the memory grown first by the page, in 0.34 s. **The host grows memory ahead**, by the file's size times 16 before an open and in steps of at least 16 MB after. Sixteen, not fourteen: how much a file takes depends on how many clips are in a megabyte, and made-up files took between 11 and 16 times their size.
- Over 40 rounds of open, 9,048 edits, undo, save and close, memory stayed at 69.2 MB. Over 300,000 interface steps with scrolling it stayed at 5.13 MB. Nothing leaks in what exists.

## 3. Drawing the interface

### What the toolkit is today

It was made for native windows; the browser host is its youngest part. Our trial: no pictures (our own layer draws them), every text drawn again each frame on a window-sized canvas (20.8 ms between frames while scrolling, 6.9 ms at rest), kit parts that count 7 points a letter, a fixed list of system fonts. Open issues in its tracker on the browser host: text that is no control is missing from the page for screen readers (#7685), an app's own fonts draw as the system font (#5882), a swipe does not scroll (#5880), shortcuts with Ctrl, Cmd or Alt never reach the app (#5878), no input-method protocol with the text around the caret (#8428).

### Decision: canvas for the work surfaces, the page for text

- **Canvas, from the toolkit's draw list:** timeline, ruler, waveforms, keyframe lanes, curves, meters, the handles over the preview. Dense, custom, pointer-heavy. This is where a canvas wins.
- **Page elements, laid out by the page:** panels, menus, dialogs, fields, lists and tooltips, entirely. Blood says what is in them, as lists of parts with a key, a label and a state, and keeps a room free in the window for each row or panel; the page builds real elements there, lays them out with its own style sheet, and answers with a press or with what was typed. The browser shapes, falls back between fonts, draws emoji, cuts with "…", selects, zooms, translates and reads aloud. Blood laying out boxes for the page to fill with text was tried and taken out (NOTES.md, "Text and controls are the page's").
- **Texts on the timeline canvas** (a clip's name, a track's label, the times of the ruler) are drawn there by the browser as whole strings: measured whole, kept by text and style, and cut where the browser's own grapheme segments end. No page element per clip.
- **One owner of focus: the page's.** The canvas takes focus as one element and says which clip is current; it never keeps a second focus of its own.
- **Blood never adds letters up.** Only a text on the canvas needs a width from Blood's side: the host measures the whole text once and answers it; until then Blood uses a guess and lays out again. Proof 3 is why:

| Text | Letters added up, against the width drawn | Cuts that fall inside one character |
|---|---|---|
| English, Indonesian, Hebrew, Japanese, Chinese, Korean | 0 to +0.1% | 0 |
| Latin with kerning pairs | +3.6% | 0 |
| Arabic | +34.6% | 0 of 30 |
| Hindi | +82.9% | 24 of 44 |
| Bengali | +77.4% | 14 of 26 |
| Javanese script | +20.1% | 4 of 12 |
| Emoji | +43.5% | 14 of 27 |
| Thai, Vietnamese with separate marks | 0% | 9 of 30, 10 of 37 |

- **Typing is always a real field,** also for text on the picture: an editable element lies over the preview while the person types. Input methods then work as in any page. Check: a composition sent through the browser's debugging protocol, and once by hand with a real input method.
- **Screen readers:** the timeline is a grid of rows and clips that take focus; every command has a key. Check: the accessibility tree has a name for every control, and a script edits a clip with keys alone.
- **Styles:** one `Style` value holds the colours, sizes and shapes, the panel layout, the names (V1 or Main), the keys and a few behaviours (ripple, playing a transition). The six styles are six values of it. It gives the toolkit its tokens and the page its CSS variables from one table. No style is a branch in code.
- **Phones:** native scrolling and the on-screen keyboard come with page elements. The phone layout is its own package and no gate for the desktop.
- **No graphics card:** the toolkit's Canvas 2D path, which CI uses too, because its machines lose the device. After a lost device the page builds the renderer again, and stays on Canvas 2D after the third loss.

### Our changes to the toolkit

- **Never edit `pkg/`.** It is copied whole, pinned, and compared file by file on an upgrade.
- **Own the browser host.** The trial wrapped the toolkit's JavaScript and leaned on three inner details it does not promise. Take that host over as ours (about 3,600 lines of JavaScript and one shader file), under its licence, and change it: draw only what changed, text as page elements, pictures, fonts, icons. A test compares the byte layouts both sides use.
- Report what is general upstream; wait for nothing.

Cost: two ways to put things on screen, and a host that is ours to keep. Turned down: everything on the canvas, as the trial does. Non-Latin text, input methods, screen readers, find-in-page and phones would each be built by hand against a host that changes daily. Also turned down: everything as page elements. Thousands of clips, waveforms and keyframes cost less as one canvas than as elements.

The first package of the interface settles how far the page layer goes: one panel, one menu and one dialog built both ways, judged by the checks above and by frame time.

## 4. Drawing the video

- **`picture` answers a frame as data:** the layers in order, each with its media id and source time, a transform, opacity, blend, crop, masks, its effects with their values, and for a transition both sides and how far it is. For sound: which clips, how loud, through which effects. It imports no interface and runs in the page, the worker and the server alike.
- **The request for a frame says its quality:** preview or export. Export takes the exact source frame and all the moments of its motion blur; preview takes the nearest decoded frame and one moment. "The same bytes" is promised for export quality only.
- **One rule from a time to a source frame:** the frame shown at media time `t` is the last one whose timestamp, rounded to ticks, is at or before `t`. Preview, export and the golden frames use this one rule.
- **One working colour space:** layers are blended in their plain 8-bit display values, without conversion, as the old editor does. Changing that is its own decision, with new golden frames.
- **One player** in JavaScript draws that answer with WebGPU. The preview gives it the page's canvas, the frames the decoder has, and a smaller size. The export gives it an offscreen canvas in a worker, waits for the exact frame, and encodes. Same code, same shaders.
- **Shaders:** the old editor has 43 WGSL files with 2,126 lines: 20 for effects, 12 for transitions, 6 for layers and blending, 3 for mask distances, 2 helpers. Nine were there at the fork. All are written new from their maths (a separable blur, the standard blend modes, a LUT lookup, a distance by jump flooding): about a day for one package. The six Rust crates behind them (8,365 lines, all six from before the fork) go; `picture`, the player and the new shaders take their place.
- **3D** stays with its library. `picture` gives the scene (models by id, poses at that time, camera, lights); the 3D code draws it into a texture, which is a layer like any other.
- **Text on the video** is laid out and drawn by one JavaScript module on a 2D canvas, in the page and in the worker, into a texture kept by text, style and size. The browser shapes it, so every script works. It is equal in preview and export because the same module runs in both with the same font files, and the export waits for the fonts. `picture` only says what the text is and how each word looks at that moment.
- **Without a graphics card:** a plain path on a 2D canvas for timelines that only place, scale, crop and fade. Effects need WebGPU, and the person is told.

Check: golden frames. Sample timelines at fixed times are drawn by the old editor, which is the oracle until the switch, and by the new player, and compared (40 dB PSNR, 35 dB where text edges differ). They run on software WebGPU in CI and on a real card each night.

Cost: glyph edges differ between systems, so goldens need a tolerance. Turned down: shaping text in Blood (no shaping library, years of work for other scripts); two renderers for preview and export (they drift apart).

## 5. Old projects

Facts from the history: all 31 converters, formats 0 to 31, were written before the fork. The fork's first day was at format 31, and projects moved from the browser to folders on disk the day after. So **no project on disk can be older than 31**; a file of format 1 to 30 exists only in the browser storage of the editor from before the fork. The 199 real files tried are all 31 or 32.

**Decision: do not convert formats 1 to 30 now.** `open` keeps refusing them, with a message that names the last release that converts. A `scan` command counts the files in a data folder by format, on that computer, so the number is known before the switch. The converters are 4,936 lines of OpenCut's code (about 6,200 with the code around them, tests not counted), and a converter is defined by what the old code did: the one place where writing it new is hardest.

If `scan` ever finds one: a package `old`, pure functions from JSON to JSON, written from a description of each step, and proven by feeding made-up old projects to the old converter as a black box in CI and comparing.

**What needs proof instead is format 31 itself.** It grew for two months without a new number, and the old editor repairs some shapes when it opens a file. Check: every sample and every real file is opened by the old editor and by `project`; the two must agree on the project and on frames at twenty moments.

**While both editors live, the new one works on a copy.** Old builds strip some fields they do not know (a note's box is one), so the two must not write the same file. How they are kept apart (built in `server/store.js`):

- The new server has its own folder of projects. The old editor never lists it.
- A folder is the new server's only when it has an `owner.json`, which the server writes last when it makes or copies a project. Without it the server opens nothing and writes nothing there, so a wrong setting can't reach a project that is open in the old editor.
- **Open in the new editor** reads the old project's file once and copies it. A text that was caught half-written is refused as damaged when it is opened, and is copied again. The old folder is never written. Media stays where it is and is read from there.
- The copy keeps the hash its original had, so the projects page can say that the original changed since.
- At the switch, each old folder gets its `owner.json` in place, once, and from then on only the new server writes it. The last release of the old editor has to know that file and open such a project as a copy: that is one small change there, and the gate's work, not this package's.

## 6. The order of moving

### Side by side

- The new page has its own address on the same server. **Open in the new editor** copies the project (media is linked, not copied) and opens the copy. Nothing goes back to the old editor before the gate.
- `blood/` and the new page live on their branch until the gate passes. The folders share no file with the old editor, so following `main` costs nothing.
- Parity is counted against one tagged commit of `main`. Each later change of behaviour there already adds a row to `docs/behaviour.md`; that row is the ticket for the new editor.

### Foundation, in this order

| Package | Border | Done when |
|---|---|---|
| F1 Steps (built) | `project`: ids, item edits, `Step`, its JSON, the log, the writer's side, undo per writer | The five cases of proof 2 end right; random steps of three writers, in any order of arrival, give the same file on every side; every edit round-trips through JSON; the 199 files still save byte for byte |
| F1b Contracts (built: `contracts/`) | The frozen answer of `picture` for one frame; how a feature package adds its messages | F4 and the feature packages start from a written contract with samples, not from each other's code |
| F2 Host and journal (built) | `core`: one project behind calls and answers. `web/host`: memory ahead, the journal, trap, replay, build hash, crash file | A trap forced at a random call, 10,000 times: no answered step is ever lost; a 16 MB file opens under 0.5 s; two hosts and a log end with the same text; 40 rounds of open and close leak nothing; a damaged file gives its reason |
| F3 Server (built) | `server/`: `core.wasm` in the server, the step log on disk, the step API, file writes | The file on disk equals the log played from the start; an agent and two tabs edit one project at once in a test, also with lost connections; a server stopped at any write and a full disk lose no answered step; two tabs that cut one clip never leave clips on each other |
| F4 Player | The frame format, the player, the golden harness | Ten sample timelines within tolerance of the old renderer; preview and export of one frame are the same bytes |
| F5 Interface host | The own host; one panel, menu and dialog both ways | Arabic, Hindi and emoji in a field and a label match the browser's own drawing; every control named; scrolling 3,000 clips with pictures under 16.7 ms a frame |

F1 comes first. F2 and F5 can start beside it; F3 needs F1, and F4 needs the frame contract of F1b.

A feature package adds no edit of its own: it builds steps from the edits of `project`, and keeps its data in a clip's settings. A new kind of edit is a change to `project` in five places (`NOTES.md`). Its messages go by its own prefix, and it is listed once, in a file a script writes from the workspace's members, so no feature touches another's file. `contracts/features.md` is the contract, and `example/` a whole package to copy.

### Features, in parallel after the foundation

Each package brings its rules in Blood, its part of the interface, its agent operation and its checks, and touches no other package's files.

| Package | Bullets of `docs/features.md` it covers |
|---|---|
| Timeline basics | select, move, trim, split, delete, ripple on Main, snapping, roll, slip, slide, tracks, markers, In and Out, keys |
| Media and import | the bin, parts of a recording, links, sounds, music, images, audio tracks of a file |
| Preview and transform | handles, mirror, masks, attach, follow a point, motion blur |
| Text and captions | styles, presets, words, templates |
| Motion | keyframes, in and out animations, sway, wiggle, loop, spring, follow, shake |
| Looks | effects, LUTs, curves, green screen, outline, transitions |
| Speed | ramps, reverse, stabilize |
| Sound | effects, track effects, loudness, meters, beats, snap to words, voice |
| Scenes | several cuts, compound clips, multicam, covers |
| Export | checks before export, range, WAV, PNG, subtitles, chapters |
| With an agent | notes, review, earlier versions, changes while away, candidates, moments |
| 3D panels | the 3D tab, scenes, poses, faces; the engine stays |
| Shell | six styles, English and Indonesian, shortcuts, projects page, setup, storage |
| Agents on `core` | the draft operations (about 30), frames, checks, the short answers for small models |
| Phone | its own layout |

The same five checks close every package:

1. **Rules:** Blood tests, with each row of `docs/behaviour.md` for that area stated again; every action undone gives the bytes of before.
2. **Against the old editor:** one script of actions runs in the old editor and in `core`; the projects must be equal.
3. **Screenshots** in each style, against approved ones.
4. **Without a mouse:** every control named; the feature done with keys alone.
5. **By an agent:** a small model does it through the server's operations.

### Ready to replace

1. Every bullet of tier A (7.1) at the parity commit is done, and every `behaviour.md` row of those areas has a passing check.
2. Every real project opens; frames at twenty moments are within tolerance; an export has the same length and loudness within 0.1 LU.
3. The whole-edit browser workflow passes on the new page.
4. Two weeks of the owner's daily work on the new page: no lost step, no return to the old page for a tier A feature.
5. Start time, frame time while scrolling and export speed are no worse than the old editor's, in numbers.
6. The provenance check (7.8) passes.
7. A small model makes a short through the new server.

Then the addresses swap, and the old page stays reachable for one release.

### The very last step: a repository of its own

Agreed with the owner on 28 December as the end of the plan, **not to be done before**, and the owner is asked once more right before it. When the new editor has replaced the old one and no code of the forked tree is left, this repository is renamed (for example `bopcut-lama`) and archived with its history, issues and pull requests. A new `bopcut` starts with only the new editor and a new history. The reason: the list of contributors here still shows the history of the forked tree.

What has to be right first, in this order:

1. **The gate above has passed,** the swap has held for one release, and the provenance check (7.8) finds nothing in the whole tree, not only in `blood/`: installer, launcher, workflows, docs and pictures too. A file that fails stays behind.
2. **Copies that are installed.** This is the dangerous one. An installed copy is a git checkout that only goes forward on `main` (`script/start-local.mjs`), and a new history is not a step forward: it would refuse every update from then on. GitHub also stops leading the old address to the renamed repository as soon as a new one takes the name. So the last version published from the old repository has to know the move: it checks where it stands, takes the new history beside the old one, keeps projects, media and settings, and can go back. It is out for some weeks before the rename. A copy that was asleep all that time gets one plain sentence with the installer's address, and loses nothing.
3. **The name `bohanyt/bopcut` and every address with it.** Today it is written in 17 files: `script/install.ps1`, `install-bopcut.cmd`, `uninstall.ps1`, `uninstall-bopcut.cmd`, `start-local.mjs` (from the checkout's remote), `.github/workflows/installer.yml` and `editor-builds.yml`, `CONTRIBUTING.md`, `SECURITY.md`, `SUPPORT.md`, both READMEs, `docs/setup*.md`, `docs/features*.md`, `GOAL.md`, `apps/web/src/site/social.ts`. Outside of this repository: the site bopcut.app, and every project and computer that fetches from here. List them again on the day; each is tried once with the new address.
4. **Releases.** `editor-builds` (the ready builds with `newest.txt`) and `installer-windows` exist in the new repository, with tested files, before the name changes hands. The compiler archives we keep (7.2) move too.
5. **Actions.** No secret of our own is used by a workflow today, only the token GitHub gives. Look again on the day; a secret is entered by the owner, never copied by an agent. Permissions, branch rules, who may open pull requests, private vulnerability reports and the description are set by hand in the new repository.
6. **Licences.** With none of the forked code left, its notice is no longer needed for the code. It stays for everything that is still taken from others: `NOTICES.md`, `pkg/THIRD-PARTY-NOTICES.md`, the toolkit, fonts, sounds and models. When one line is in doubt, the notice stays. The archived repository keeps its licence as it is.
7. **Open issues** worth keeping are written again in the new repository, with a link to the old one. An archive takes no more answers.

Order on the day: a full copy of the old repository on a disk (`git clone --mirror`, issues and releases); the owner's word; rename; the new repository with its releases; one new installation and one update of an old copy, on two computers; only then the archive. Until the archive, everything can be taken back by giving the names back.

## 7. Where this fails

Likely and bad are my judgement. Each has the cheapest early test and the point to stop or turn.

### 7.1 The old editor grows faster than the new one catches up (likeliest)

In the last 14 days `main` took 476 commits and 189,526 added lines: about 15,000 changed lines a day. It has about 945 test files with about 7,000 tests, and 102 bullets on the features page, some of them very deep (characters that act, block buildings). "The old editor stays until the new one can do the same" chases a target that moves this fast, with every feature needed twice meanwhile.

- **Likely:** high. **Bad:** the rewrite never ships, and the effort is lost.
- **Test:** each day, rows of the parity list closed against rows `main` added: `PACE.md`.
- **The owner's word (28 December):** `main` goes on getting features, and Blood goes on catching up. That is what this is meant to prove, so nothing on `main` is stopped for the turn below without asking.
- **Turn:** after two weeks of feature packages, if closed rows are under three times the added ones, do one of two things. Stop new features on `main` until the gate. Or make the gate two tiers, which I recommend from the start: **tier A** is daily editing (timeline, media, preview, text and captions, motion, looks, sound, export, notes, the shell); **tier B** is the long tail (3D acting, block buildings, cutouts, voice tools), reached from the new page by opening the project's copy in the old page until each has moved.

### 7.2 Blood changes, or stops

The public repository is 16 days old. It had seven releases in six days and has 3,571 open issues and pull requests. Its README says early pre-alpha, no backward compatibility before 1.0, and known gaps in the ownership checker. 0.0.24 came with 135 migration rules and several enums that break a `match`; 0.0.23 fixed a wrong loop compile that 0.0.21 and 0.0.22 had.

- **Likely:** breaking changes are certain. Nobody can say whether it will stop.
- **Pin:** the toolchain number in the workspace; `pkg/` copied; the compiler archives for CI's systems kept with our own releases with their checksums, which its MIT licence allows. A built wasm keeps running without Blood.
- **Upgrade:** on purpose, on a branch, at most every two weeks and never in a release's first week: the rewrite rules, all tests, the goldens, size and time. Hours when the rules cover it; a release with a wrong compile costs days. That is why releases get skipped.
- **Way out:** `core` is pure functions over plain data with a JSON wire. Keep it so: no services, no toolkit, test cases stored as data (project in, step, project out). Then moving `core` to Rust is translation, checked by the same cases. The interface would be written again.
- **Stop:** two compiler bugs within a month that each block work for over a day with no way around; or 60 days with no release while a bug blocks us. Then freeze on the pin and plan the translation of `core`.

### 7.3 A trap or a compiler bug in a long session

Measured in section 2: no growth in memory; one trap ends the project in that module. The wasm stack is 1 MiB (#7101), so deep recursion over nested compound clips traps too.

- **Likely:** high, since any index or sum can trap. **Bad:** lost work without the journal; a blink of half a second with it.
- **Test:** F2's forced traps. Count real traps per day of use from the first dogfood day on.
- **Turn:** above one trap a day of real use after a month, split the interface from `core` into two modules, so a drawing trap leaves the project standing.

### 7.4 Video inside the interface

The toolkit draws no pictures. Thumbnails and the preview are our own layers, each one more redraw of the window. A menu has to lie over the video and the video over the timeline. Scrolling 3,000 clips takes 20.8 ms a frame today, and 13 of those the browser spends showing two window-sized canvases.

- **Likely:** medium. **Bad:** an editor that feels slow every minute of use.
- **Test:** F5's frame time, and one screenshot of a menu over the preview over the timeline.
- **Turn:** if the own host cannot hold 16.7 ms on integrated graphics, the timeline gets its own WebGPU layer from a Blood draw list, and the toolkit keeps layout and input only.

### 7.5 Letters, layout and reading aloud

Proof 3, and the open issues in section 3.

- **Likely:** certain with everything on the canvas. **Bad:** broken for Arabic, Indic scripts and emoji, and shut for screen readers.
- **Test:** F5.
- **Turn:** taken, both steps. Text became page text, the mixed layer showed its seams (a menu that is no menu to a screen reader, Tab 20 times to a clip), and all of the chrome is page elements now; the canvas keeps the timeline and the preview.

### 7.6 Size and start time

`project` alone is 614 KB of wasm (207 KB gzipped) from about 2,900 lines without tests: about 200 bytes of wasm a line. The interface trial is 1.1 MB (407 KB gzipped). At that density, 100,000 lines of Blood are about 20 MB, 7 MB gzipped. Two modules cannot share code, so only whole engines can be split off.

- **Likely:** medium. **Bad:** a slow start, worst on phones.
- **Test:** CI prints the bytes of each package and the time from address to first frame, every build.
- **Turn:** at 15 MB for the main module, look for repeated generic code before adding features.

### 7.7 Debugging at a user

A trap gives a kind, an expression number and a function name. The VM shows no `dbg` output and no line for a failed assert. Keep, for each build hash, the table from expression to source line; write the trap record and the last fifty step kinds to the local log; the journal replays the crash. Cheap, and needed from the first dogfood day.

### 7.8 OpenCut parts carried over unnoticed

By the diff from the fork to now, about 78,000 lines from before the fork are still in the code, 17.5% of it: most in the timeline (14,000), storage and renderer services (12,000), components (8,000), masks (6,000), the preview (4,000), stickers, commands and animation (3,000 each), and the Rust crates (3,300).

What can be proven, and how:

| Part | Proof that none is left |
|---|---|
| Code | At the switch `apps/web/src`, `rust/` and the wasm package named after OpenCut are deleted. A check lists every source file and fails on one outside the new folders. |
| Any file | No blob in the new tree has the hash of a blob in the fork's tree. Exact and cheap; it covers pictures, fonts, icons, test data and shaders. |
| JavaScript and WGSL | These could be copied letter for letter. A fingerprint scan of the new files against the fork's tree fails on a shared run of more than about 30 tokens. Blood cannot share runs with TypeScript. |
| Texts | The new dictionary is compared with the one at the fork. Sentences are written new; one-word labels such as "Split" are listed and kept. |
| Icons | Both icon sets come from their own projects, not from OpenCut; keep their licences. Pictures in `public/` that were there at the fork are drawn again or dropped; the blob check proves it. |
| Tests | Written from `docs/behaviour.md` and the feature list, never translated file by file. |
| Rust | All six crates are from before the fork. None stays. |

What cannot be proven by a machine: that no structure or idea was carried over. Two things stay on purpose: the names in file format 31, which is an interface kept so that projects open, and the old editor as a black-box oracle in CI, removed at the switch. OpenCut's MIT notice stays in the repository as long as any release contains its code, and its credit after that.

- **Likely:** medium for JavaScript, shaders and pictures; low for Blood. **Bad:** the reason for the rewrite is not met.
- **Test:** the blob check, run on this branch today: 373 files, none with the bytes of one of the fork's 1,124 files. The token scan is still to be written; both then run in CI.

### 7.9 Licences of what is copied

Blood and its packages are MIT. Its notices list Unicode data (the standard library's tables are in every build) and several works that apply only when their package is linked (compression, terminal, crypto). The JavaScript engines we keep have licences of their own, and the fonts too.

- **Likely:** low. **Bad:** a public release without a required notice.
- **Test:** a notices file made from what the build really links and what the page really loads, shown in the editor; CI fails when a dependency has no entry.

### 7.10 Two sides that disagree

The page and the server run the same wasm, so the same step gives the same project. A number written as text is the only place they could part. F1's random test compares files byte for byte across both. The build hash on connect covers a page left open over an update.

### What I would change in the plan

- Formats 1 to 30: do not build the conversion. Count first (section 5).
- The whole interface on the toolkit's canvas: no. Text and fields in the page (section 3).
- "The same" as the gate: make it two tiers (7.1).
- "In Blood" for everything: no. Rules and interface in Blood, engines behind borders (section 2).

## The three proofs

Trial code is kept outside the repository.

1. **A long session in wasm.** The `project` trial module in Node, with made-up projects of 3,000, 10,000 and 30,000 clips. Memory flat at 69.2 MB over 40 rounds of 9,048 edits; 300,000 interface steps flat at 5.13 MB; peak memory 13 times the file; first open of 15.8 MB in 4.0 s, or 0.34 s with memory grown first; a 49.7 MB file took over 110 s without that. After one trap every call on that project traps.
2. **Two writers on `project` as committed.** Five tests in Blood's VM, each passing when the wrong thing happens. All five pass.
3. **Letter widths.** Headless Chrome, the toolkit's font at 12 and 13 px, fifteen texts. Adding letters up is right for six scripts and up to 83% too wide for the others; in Hindi 24 of 44 cut places fall inside a character.
