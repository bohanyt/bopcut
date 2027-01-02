# Blood packages

The editor's new parts, written in [Blood](https://blood-lang.org) 0.0.25.

| Folder | What it does |
| --- | --- |
| `tempo/` | Times in ticks (120,000 a second), frame rates and their frames, times as text and back |
| `project/` | A project as typed data: open, save, find, change; steps of several writers, undo per writer |
| `core/` | One project behind bytes: the calls and answers of `core.wasm`, for a page, a server and a tool |
| `corecheck/` | The same module with calls that trap on purpose, for the checks of the host and the server. Never shipped |
| `server/` | The server's side of the steps, in JavaScript without a framework: a project's folder with its step log, the open projects, a writer's seat, the same over HTTP |
| `timeline/` | The editing rules: what adding, moving, trimming, ripple, speed and so on do to a project |
| `picture/` | What one frame shows, and which sounds play: every value worked out, for preview and export alike |
| `reel/` | A frame, or the sounds of a stretch of time, as flat numbers that JavaScript reads in place. The layout is in its `README.md` |
| `editor/` | The interface: timeline, details, menu, theme. All looks are in `theme.blood` |
| `web/` | The page around it: drawing, files, video, preview. `web/ui/` is the toolkit's browser host, taken over as ours (`ORIGIN.md` in it) |
| `web/host/` | The JavaScript that owns a module: memory, the journal, what happens after a trap |
| `app/` | The editor as a person starts it: one file to open, the server with the pages, a window of its own on Windows (`window/README.md`) or an icon near the clock, a data folder of its own; `pack.mjs` makes the folder, `pack-web.mjs` the one without a server for a website |
| `check/` | Checks of the built page in a real browser |
| `pkg/` | The toolkit, copied from Blood. Don't edit it |

## Commands

Run these in `blood/`. Keep the compiler's cache outside the repository: set `BLOOD_DB` to a folder of your own first.

```sh
blood check project tempo
blood lint project tempo
blood test tempo --engine vm
blood test project/edit_tests.blood --engine vm   # one file; all of project takes about two minutes
blood test project/writers_tests.blood --engine vm --seeds 100:20 --shrink-probes 0
blood test timeline/place_tests.blood --engine vm # one file at a time
blood test timeline/random_tests.blood --engine vm --seeds 100:4 --shrink-probes 0
blood test picture/picture_tests.blood --engine vm # against the frames of the editor before this one
blood test reel/reel_tests.blood --engine vm      # the numbers of a frame
node check/frame/read.mjs                         # `web/frame/read.js` against the same numbers
blood bench project                               # needs Clang
blood map --sig project                           # what the package offers
```

The page:

```sh
blood build editor.wasm.root --cdylib --target wasm32-unknown-unknown -o web/editor.wasm   # needs Clang and wasm-ld
blood build reel.core.root --cdylib --target wasm32-unknown-unknown -o core.wasm           # without an interface
node check/frame/module.mjs core.wasm             # frames and sounds out of that module, against the editor before this one
node check/exports.mjs                            # the module has what the page calls
node check/layout.mjs                             # the page reads a frame as the toolkit writes it
node check/rows.mjs                               # random hands on the timeline: each frame is as one drawn from nothing
node check/run.mjs                                # clicks through the page in Chrome; names of subjects run only those
PART=1/3 node check/run.mjs                       # the first of three parts of the subjects, as the build server shares them
CORE_WASM=core.wasm REEL_WASM=reel.wasm PACKAGES=node_modules node check/storm/run.mjs   # five minutes of random hands, and everything that can fall down
CORE_WASM=core.wasm node check/run.mjs shared     # with the real server of the steps: two tabs and an agent on one project
sh check/vm-tests.sh                              # the tests of editor/ without a C compiler
CORE_WASM=core.wasm node check/long/growth.mjs    # how the work of an edit grows when the film is four times as long
node check/long/media.mjs FOLDER 120              # two cameras and two microphones of a talk of two hours, made up, with the faults of real recorders
```

Whole working days on the real server, which is killed in between, with footage made up by `media.sh` (`core.wasm` and `reel.wasm` in `blood/`, `web/editor.wasm` built, the packages in `node_modules/`, or `PROGRAM` naming a folder that has them):

```sh
sh check/days/media.sh FOOTAGE short && SHORT=1 SEED=2 node check/days/run.mjs FOOTAGE PICTURES   # one day in under five minutes
sh check/days/media.sh FOOTAGE && DAYS=3 node check/days/run.mjs FOOTAGE PICTURES                 # 20 minutes of footage, three days on one project
```

The module of one project, and its host:

```sh
blood build core.wasm.root --cdylib --target wasm32-unknown-unknown -o web/host/tests/out/core.wasm
blood build corecheck.wasm.root --cdylib --target wasm32-unknown-unknown -o web/host/tests/out/core-check.wasm   # the module of the checks
node --test "web/host/tests/*.test.mjs"                         # the host on a stand-in for the module, no compiler needed
CORE_WASM=web/host/tests/out/core-check.wasm node --test "web/host/tests/*.test.mjs"   # on the real module
TRAPS=500 node --test web/host/tests/traps.test.mjs             # fewer forced traps than the 10,000
node --test "server/tests/*.test.mjs"                           # the server on the stand-in; with CORE_WASM as above, on the real module
sh web/host/tests/run.sh                                        # all of it, as the Blood host workflow runs it
```

The editor as a person starts it:

```sh
node app/app.js --data FOLDER --port 4870         # from the sources, with core.wasm in blood/ and web/editor.wasm built
node app/pack.mjs --system windows --core core.wasm --editor editor.wasm --packages node_modules --node FOLDER --out OUT
node --test server/tests/app.test.mjs             # with CORE_WASM
```

The programs of others, FFmpeg and yt-dlp (`app/tools.js`): one the computer has is taken without a word. On Windows a missing one is fetched from its makers into `tools/` of the data folder, and only when the person agreed. What they said is one small file in the data folder, `tools-wanted.json`, which the editor and whatever installs it both read and may both write, at any time:

```json
{ "ffmpeg": true, "yt-dlp": false }
```

`true`: they agreed, so it is fetched at the next start without asking, and a yt-dlp of ours is renewed every two weeks. `false`: they said later; the page asks when something needs it. A name that is missing, a file that is missing or can't be read: not asked yet. Nothing is fetched for a name that is not `true`. `GET /tools` says how each stands, `POST /tools` takes an answer from the editor's own pages only. In the page (`web/tools.js`) whatever asks the server goes through `withTool`: a refusal that names a missing tool (`web/tool-in.js`, "FFmpeg is not installed") becomes the question, and the same thing is done again once the tool is here. An agent hears that the person has to agree, and where.

The first page (`app/home.html`) takes files that are dropped or pasted and links that are pasted: `web/arrive.js` makes a project, sends the files and opens the editor with them in the address (`place`, `link`), and `web/arrived.js` takes them out of it. That page loads nothing of the editor itself. Files dropped there while others are on their way go into the same project, and one that is converted has a line of its own. `/app.webmanifest` lets the browser open the same address in a window of its own.

"Connect your AI" on that page (`web/connect.js`) shows how a program gets in, with this editor's own address. `/bopcut.mcpb` (`app/extension.js`) is an extension for chat programs that start their servers themselves: a zip with `app/bridge.js`, `app/place.js` and `server/mcp.js`, made when it is asked for. It knows its editor by the mark of the data folder (`/alive`), so it finds it on another port too, and answers while the editor is closed.

Projects of the editor before this one: `app/takeover.js` looks into its data folder and says of each project what would be lost or changed; with `--do` it copies the ones that are named. Nothing is written there. The files get a second name (a hard link), or `--copy`, or `--use` where they are. Its clips are called by their files, as they were shown there (`calledByFile`). The person's `PREFERENCES.md` (in that folder, in `AGENT_WORKSPACE` and `AGENT_PREFS`, or where `--rules` says) go to `habits.take_over`. Fonts that its texts name and nobody has here are fetched from Google Fonts after a copy; a look only names them. Most families of this editor come in one weight: the others are fetched too, and only the projects that had them there get them (`weights` in `kept/media.json`), so that no text made here gets thin.

```sh
node app/takeover.js --from FOLDER                # a look, writes nothing
node app/takeover.js --from FOLDER --do ID        # or --do all
```

The first page does the same with one press (`web/older.js`, `server/older.js`). `Older` finds that editor by itself: folders the person chose (`.older.json` beside the projects), `BOPENCUT_DATA`, the folder of its installer (`BOPCUT_DIR`, `~/bopcut`, Windows' list of programs) and what `apps/web/.env*` there says. Whoever runs it out of a clone has none of these: then `older-near.js` asks the ports it starts on (3000 to 3010, `BOPENCUT_PORT`) on this computer once what runs there and where its packs are, and when nobody answers it looks once through the person's own folder, three deep, and on Windows through the top of the disks. No look waits for that: the answer has `seeking`, and the page asks once more with `?waits=1`. What is found is kept (`found`), and what the person removes under Setup is not found again (`not`). Only a data folder that was given in the shell alone, apart from the folder of its agents, can't be found so. It looks when the page opens or comes to the front and at no other time. A look reads names, times and the first 16 KB of each project, and that again only when its time is another: 100 projects of 3 MB take about 65 ms the first time and 17 ms after that, and the list of the projects here does not wait for it.

- What was brought here knows its original (`from` in `owner.json`: its id, its folder, when it was made there, the time and the sum of its text, and sums of its script, its brief and its words), so a second press opens the one that is here. Two at once are done one after the other. Two folders with a project of one id are two projects (`#standing`), unless it is the same one; when its folder is gone, one that was made at the same moment goes on in its place.
- One that changed there since has a line with a press of its own; only a later one counts. One that came as a `.bopcut` file is as old as its text says. Nobody edited the one here (`isEdited`: no step, none put aside, and the same script, brief, words and files with their names, places and sizes; asked again just before anything is replaced): the newer one takes its place (`putOver`, with the project shut, `Rooms.within`) and what it was is a version. A file that is gone there and lies here still stays. Otherwise it comes beside it.
- One that was copied with `app/takeover.js` before this page was there has only the id of its original (`owner.json`), some a sum of its text. It is known by that and by when it was made, which its own text says. When there are two it may be from, the newer one never takes its place and comes beside it.
- Files get a second name and take no room twice: when the other editor deletes its own, they stay here. A program that writes into such a file, and not a new one in its place, changes both: this editor and the other one never do. On another disk they are played where they are (`Files.use`, and only what is in the bin of that project), and then a file that is deleted there is missing here.
- `server/elsewhere.js` copies such files into the project when somebody asks: from the line on its card (only files of the other editor), from the bin (any file on another disk), or `"copy":true` of `takeover`. One file after the other, each in the bin as soon as it is whole and on the disk, so it can be stopped and the disk can be pulled. A file that was written meanwhile is copied again. That is no edit of the project (`unedited`), and the next newer one plays the copies that are the same still. Pages follow it in `GET /elsewhere?follow=ID`, a line of JSON at a time.
- One whose file is damaged there, as after the power went, stands in the list with what comes of it: its latest earlier version that is whole (`wholeIn`), and `damaged` says of when that is, or "" when there is none. It never takes the place of one that is here, also when only reading it whole shows the damage: then the first press says so, and a second one brings the version. When the file there is whole again it is the newer one, whatever its time. A file written in the last ten seconds counts as being written, not as damaged.
- What that editor keeps beside the text comes too: its earlier versions (`takeVersions`, each moment once, `joinVersions` when a newer one takes the place), the audio track chosen for a recording and the beats of a song (`withSounds`, settings of the clips here), whom to name for a sound, and the link of a video of which only the small copy is there. What was taken out of its bin and waits for an undo (`media/_removed`), and what a refused draft left (`staged`), does not. Left there: its undo, its glossary and the passages marked in "Find moments", for which nothing here has a place.
- `server/older-desk.js`: the person's text styles, templates and packs come with the first project that is brought, each once (`desk` in `.older.json`). Nothing that is here under their names is replaced, and what is taken away here does not come again. The style that new texts got there is taken only when no other project is here.
- Those that the person archived there are apart (`archived` of a look), one press away on the page.
- An AI has `takeover`, the first operation of a list (`== takeover` in `agent/guides.txt`). It names a project there by its id or folder, never a folder that the person did not choose.

The packed folder has the editor in versions, each in a folder of its own, because a program that runs can't be replaced on Windows:

- `app/` is the starter: Node.js, `start.js` (`app/starter.js`), and what it goes by. Shortcuts lead there, and an update never changes it.
- `versions/12-1a2b3c…/` is a version: `blood/`, `notices/`, `made.json` with the size and the sum of every file, and Node.js when an update brought it. Without one the starter's own runs it, so the packed folder has it once.
- `versions/current.json` says which one starts and which was before it. The rules are in `app/choose.js`, what is done on the disk in `app/shelf.js`.
- A version is deleted file by file, by its own list. With anything else in it, a file, a folder or a link, it stays as it is.

#### Updates

A program that is packed with an address and a public key (`pack.mjs --updates URL --key KEY`, kept as `blood/updates.json`) looks for newer versions; any other one has no button, no line on the first page and asks nobody. Nothing is released yet: no address, no key.

- **What is there** (`app/release.mjs`): `newest.json`, its Ed25519 signature `newest.json.sig`, and up to three archives named by their own sums: Node.js, what rarely changes, the program. An archive has no names in it, only the files one after the other in the order of the signed list, so nothing but the list says where something goes.
- **Looking** (`app/updates.js`): three minutes after a start and then every six hours, the signature first; the same as last time ends the look. Order: signature, number, room on the disk, archives by their sums, `versions/.new-ID`, every file against the list, the disk, the name. What goes wrong leaves a line in the log and nothing else; who pressed "Look now" reads a shorter one, in both languages (`saidOf`). A place that sends nothing for 30 s is given up. A fetch that was cut off starts anew. A version that needs a newer starter (`STARTER` in `choose.js`) is refused: that one comes with a setup.
- **Changing** (`app/updates-http.js`, `web/updates.js`): only when the person presses the button. Which version starts is written down before anything ends: when that can't be, the editor goes on and says why. It waits for what is under way: requests that run, a small copy, a file that is copied, a cutout, and what a page holds (`holdUpdate`: an export, a recording, speech, text that is typed and not saved). A page says so again every half minute, and counts as gone after three minutes in which the computer was awake. Models that are being fetched are not waited for: they go on where they were. Pages keep their unanswered steps (`seat.keep`) and come back at the same project, place and selection; when the storage is too small, the history goes first and the steps stay.
- **Watching** (`app/starter.js`): the new one has 30 s to answer and to show its first page, and then to stay up for 7.5 s, or the version before is back by itself, and the page says so. That holds also when `current.json` can't be written, as on a full disk, or when the system does not start its program. After two such times it is not offered again.
- **Going back**: at the foot of the first page, with the version, the switch and "Look now". The version that was left stays there and can be used again; nothing up to its number is offered by itself.
- **Projects**: `FORMAT` in `server/format.js` goes up when a version writes what the one before can't read. The first step under a newer format keeps the text from before as a version of the kind `update`, which is never cleared away. The format stands in `owner.json` and right after `v` in the first record of `steps.log`; that place stays the same in every version to come, because older ones read it. A version that meets a project of a newer format writes nothing into its folder, and the first page offers the kept text as a project beside it.
- **Deleting** (`Shelf.clear`, `mayGo`): fifteen seconds after a start and when a newer one came, and only what is neither this version, the one before, one that waits nor one that runs with other data.

A release: pack with `--number` higher than ever before, with the same address and key; `release.mjs --key` with the private key, which never comes near the repository; put the archives there first and `newest.json` last.

The **Blood app** workflow packs it for Windows and Linux, starts both and keeps the folders for five days. On Windows an account without special rights starts it (`check/app/windows.ps1`), and `check/app/window.ps1` uses its window as a person does: closing it, saving an export, a file dragged in. `check/app/older-windows.mjs` brings projects of the editor before this one here from other folders and from a second disk that is pulled in the middle. No box of the window may open inside of an answer of the browser, and the window may not close in one: until that answer is over nothing else of the browser comes, no other answer and no word that a download is done (`Going` in `Closing.cs`). The job "large downloads" has many in a row that end while the window asks. What goes on in the page and must not be cut off says so with `holdClose` (`web/before-close.js`). Started by hand it takes some jobs alone: `gh workflow run blood-app.yml --ref BRANCH -f part="setup newcomer"`.

#### The installer

`app/setup.iss` makes one file for Windows out of the packed folder, for one person and without special rights: a page with what it needs, a bar, a button that opens the editor. Nothing signs it, so it stays in the jobs of that workflow.

- **The window.** With `bopcut.exe` in the packed folder the shortcuts and the last button open that; without it the editor opens in the browser. Each version has its own in the folder `window`, and that `bopcut.exe` opens it when it is another one; only a setup ever replaces what the shortcuts lead to (`app/window/Program.cs`).
- **One that runs.** The setup sees it by its programs, asks once, and closes the window as its own button does, so an export that goes on is asked about. When it stays open, nothing is installed over it and nothing is removed.
- **Removing it.** Projects are never asked about and never deleted: at the end it says how many there are and where, and a new installation has them again. Recordings that are in no project yet stay with them (`IndexedDB` in the folder `window`, and the port it belongs to), and keys for speech, which it says. What goes: the program with all versions, the shortcuts, the tools, the log, what else the window kept (`window` and the files `window-….txt` in the data folder), small copies and models. Only who writes `/projects` behind the uninstaller deletes the projects too.
- **A newcomer.** `check/app/newcomer.ps1` and `newcomer.mjs` are one evening on a clean Windows: installed with the mouse, opened by the shortcut, a video dropped in, links pasted, a line recorded, an export, closed in the middle of one and while somebody types, opened again, a newer version and back, removed, installed anew. It goes through the debugging port of the window. Each step has a picture, and one that fails does not stop the others.

The editor without its server, for a website, is a folder of its own:

```
node app/pack-web.mjs --editor web/editor.wasm --packages node_modules --out OUT [--under PATH]
```

All but the pages lies under `files-<sum>/`, so that a browser may keep it for good; `_headers` says that in the form Cloudflare Pages reads. The folder of the packages is not called `node_modules`, because the tool that uploads leaves such folders out. The **Blood** workflow makes it, checks it behind a host of plain files (`check/lib/site.mjs`) and keeps it as `blood-website` for a week. A tab that was open while a new one went up can't load what it had not loaded yet: it has to be loaded again, and the work is there.

The **Blood** workflow builds the module and runs all of this. Its `blood-page` artifact is the page with the module.

`--engine vm` needs no C compiler. Without it, tests are built with Clang.

`--seeds START:COUNT` runs only the tests that take a seed, about six seconds a seed for the three writers. A failing seed is made smaller for minutes unless `--shrink-probes 0` is given; `--seed N` runs it again. `-k TEXT` picks tests by name.

## How `project` works

- `open(text)` reads file version 31, and 32 when the project has a multicam scene. Older and newer files are refused with a message. A damaged file gives `Damage`, with the place in the file.
- `save(p)` writes the same bytes back when the file was compact JSON and nothing changed. A file with spaces and line breaks keeps its values, not its spacing.
- Each record has a `Layout`: the order its fields had, and raw JSON for unknown fields. A known field with an unusual spelling (`1.0`, `null`) is kept too, until its value changes.
- Every change is an `Edit`. `Project.apply` makes it and returns the edit that takes it back.
- An edit names what it changes by id. Where a new thing goes in its list (`hint`, `before`, `at`) is a wish: when that place is gone it goes last, and an edit is never refused for it.
- `Project.apply` first writes the edit as JSON and reads it back, so a project holds only what every other writer would hold too. What a file can't hold is refused as `Refused.Unwritable`: a time past 2^53 − 1, a setting that is no JSON, a scene with one clip id twice.
- An edit costs one clip, not a copy of the project. Inserting or removing also shifts the clips after it on that track. Adding, removing or moving a track costs nothing later: the place of a clip is kept by its track's id.
- `changed` on a scene, track and clip is the `revision` of its last change. A view compares it to see what to draw again.
- Edits don't check editing rules. Overlaps, snapping and ripple belong in a package on top.
- `open_first(text)` opens a file no log has opened before. When `repaired` finds something, the file is written out with it and that text is opened. So the project is exactly what its text says, and a writer that loads the log's text has what the log has, without a repair of its own.
- `repaired(p, fresh)` works on what `open` gives and gives the project the editor always had after opening that file, with a list of what it did. `open` itself only reads.
- A repair is `Assumed` when it fills in or reads differently what the file says (settings left out, a frame rate of 0, a length, a note's box pulled into the picture). The file keeps its own text there until that value changes, so opening and saving still writes the same bytes. `Changed`, `Removed` and `Added` repairs change the file: an id that is there twice, a note without a time, a link to a clip that is gone, keys of a followed setting made again, a main scene made. `Repaired.changes_file()` says which it was. `open_first` also writes the assumed values that other places of the file decide: the length of a compound clip, and that a second main scene is none.
- The places in the list are those of the file as it was opened. `fresh` hands in what the package can't make by itself: an id for a new scene and track, and the time now.
- `open` lets through what the editor let through: no settings or scenes, two things with one id, a clip without its source (kept as `.Other`), an old bookmark that is only a number. It still refuses a value of the wrong kind, with its place.

## How `timeline` works

- `timeline/README.md` lists the rules, with the test that states each. A new rule gets a row and a test.
- Each action is a function: it reads a scene (compound clips and multicam read the project) and returns `Vec<project.Edit>` for `Client.run`, or fails with a `Refusal`. `Refusal.message()` is the text for the person. Nothing changes until the edits run.
- `How` holds the frame rate and the ripple setting. `Ids` makes new ids; keep one for the session. `emit.blood` says which clips are new: `new_clips(edits)`.
- An action fills a working table (`table.blood`), changes that, and calls `finish`. `finish` closes gaps, starts the main track at 0, lets linked clips follow, makes room, checks for overlaps and compares the result with the scene to get the edits. A new action needs no code for any of that.
- `emit.blood` is the only file that builds edits. They name tracks, clips and notes by id; new clips go to the end of their track's list.
- Whole ticks and whole frames come from `tempo` (`Time.nearest`, `Time.seconds`, `Rate.grid`). Don't round a time by hand.
- Clips are found by id. The file keeps the clips of a track in any order, so sort by start where order matters.
- Clips never overlap on a track. An action that would make them overlap picks another track, pushes the others, or is refused.
- `How.by` says whose action it is. A person's leaves marks in `Clip.human_fields` on clips an agent made; an agent's action that would change what they name is refused with `Refusal.Persons`, unless `How.over` is set. `keep_persons(project, edits)` does the same for single settings: it takes them out of an agent's edits. `release` takes the marks off; a person does that with "Let the AI change this again" in the menu of a clip (`Editor.kept`), a line that is only there while a selected clip has such marks and is not locked.
- `with_looks(project, how, edits)` adds to edits of settings and keyframes what the part of a transition takes over: it starts from how the clip before it looks on its last frame. Call it, and `claimed` for a person, on edits made without an action. The actions do both themselves.
- A key is on one clip only: a copy and the second part of a split get new key ids. A setting that follows another clip has the keys of that with their ids, so a copy of both has the ids of the copy.
- `pose.blood` knows where a clip is, with what it follows. A clip whose followed clip goes keeps its way: it gets keys that give the same place on every frame.
- What an action is about, or leaves behind, is asked of `select.blood`: the clips a split at the playhead cuts, what to select after it, the clips on other tracks that stayed. Cuts, notes, In and Out as moments are in `points.blood`.
- `copy_from` and `paste_into` take the scenes of compound clips along; `copy` and `paste` only the clips.
- A copy of a compound clip has a copy of its scene (`insides.blood`), and in there everything has a new id. Whatever in a scene names a clip or a track has to be renamed in `copy_scene`.
- `trim_in` stretches a template that shows as a whole. Keep the scene from before the first stretch and hand it in: times are whole ticks, so a very short template has lost its exact ones.

## How `place` works

- `README.md` in it has every message, and which test states which rule.
- A message says where clips are to be seen. `seated` turns that into their own settings with `timeline.own_for` and `timeline.set_own_place`, the clips that are followed first. New messages make a list of `Goal` and end with `placed_step`.
- `timeline/placing.blood` has the rules for keyframes: one at the playhead, or all of them along. It works on copies of clips, and `edits_to` says what is different.
- `Work.s` is the scene with only the clips of the message and those they follow, so that a step of a drag costs the same in a long film.
- `Body` is a clip at scale 1. Its `shows` is what a crop, a box and an area leave, and all that lines up goes by that.
- The handles have no state: a drag sends each step with the project as it was at its start.

## How `picture` works

- Keep one `Picture` per project. `Picture.frame(project, scene, time, media)` gives a `Frame`: layers from the lowest up, with every place, setting, effect and mask at that moment. `Picture.sounds(…)` gives the sounds of a stretch of time, each with `gain_at` and `source_at`. A renderer needs nothing else from the project.
- Frames that are equal look the same, so the second one needs no drawing. What moves by itself has a `Clock` or `seconds`, which makes its frames differ.
- `Media` says what the project doesn't know of its files: size, no sound, a 3D model, moves by itself.
- `Picture` keeps the clips of each track by start, and looks again only at tracks whose `changed` is new. A frame then finds its place by halving and walks back over the clips that still play.
- Not here: how a text is laid out, 3D scenes, pixels. Their layers carry all settings, already worked out. `Layer.size` is `None` where only the one who draws it knows.
- `defaults.blood` has what a setting is when nobody set it, and its limits. A new effect, mask or shape goes there.
- A setting that follows another clip is read from the keys in the file. Whoever changes the other clip makes those keys again.
- `samples/` has what the editor before this one gave for made-up projects. The tests allow a difference of 0.0001, of a value's size.

## How `reel` works

- `Reel` writes one frame after another into the same memory: `write(frame)` says whether it is another one, `copy_to(out)` gives it away once. Keep one `Reel` for each place that draws.
- `README.md` in it is the layout. A change of it needs `FORMAT` in `reel.blood` and in `web/frame/read.js`, the page, `check/frame/sample.mjs`, and `node check/frame/sample.mjs` to write the sample again. That script works out the numbers from the page, not from the package.
- The first row of a list is taken before its rows are filled, so that the rows of a list lie together.

## How `editor` works

- `app.blood` holds the state and one message for everything a person can do. `view.blood` draws it and has the keys. All looks are in `theme.blood`.
- The editor has no editing rules. `edits.blood`, `clip_edits.blood`, `copies.blood` and `notes.blood` ask `timeline`, do its edits as one step, and show the reason when it refuses.
- Use `Editor.step`, never the `Client`: it makes the calls the journal keeps (`work.blood`), and keeps the compound clips right that show the changed scene.
- `commands.blood` is the list of what the menus offer. A new command is a line there and one in `choose`; a key for it goes in `view.blood`. The toolkit's host passes on plain Latin letters only: a key with Ctrl or Alt, an arrow, Delete, and a letter that has to work on a keyboard without Latin letters also go in `web/keys.js`.
- Which rule of `timeline` a key or a command asks is in `timeline/README.md`. Kept on purpose: Split in the menu of a clip cuts only the selected clips, S and the button cut all that plays at the playhead. Q and E close up on every track they cut. M puts a note and takes it away, and does not go to its text. Files dropped together go in once the last of them is open or refused: at a place they all begin there, pictures one after another (`put_aimed`), and without one with `add_all`. A clip dragged where another one is, or onto a locked track, gets a new track above that one.
- Where a dragged file, effect or transition will go is shown (`landing.blood`): the page says what is held where (`show` in `web/drop.js`), and the place of a file is worked out by what puts it there (`put_on`). Over the picture everything goes to the playhead.
- The clips of a row are drawn again only when the number of `row_stamp` (`tracks.blood`) is another one: with two hours in view that is the difference between 35 and 60 pictures a second. What a clip is drawn with and its track does not know of raises `Editor.looks` when it changes. `check/rows.mjs` finds what was forgotten.
- Long films: whatever runs after each message or each frame looks at the rows, which know what is on their tracks (`rows.blood`), and not at every clip. `check/subjects/pace.mjs` and the `size_tests.blood` of the packages count the work.
- Two hints come from `timeline`: `first_on_main` when the clip that starts the main track is moved and stays at 0, `left_behind` when clips on other tracks stay while their clip closes up. A hint is not written over by "Cut 2 clips" (`Editor.hinted`).
- Rolling, slipping and sliding are in `fine.blood`: a tool in hand (`Editor.hand`), or Alt on a plain drag. The Premiere style has buttons and keys for them; in the others the menu of a clip takes one for a single drag, since no button would show it. A drag of that kind goes its own way (`drag_fine`), and with a tool in hand the nudge keys do the same by frames.
- A box over empty ground (`lasso.blood`) begins with the press that deselects, is a pull after 5 points, and gives back the former selection for Escape and for whatever else ends it. Its corner is a time and a height among the tracks, and `mind_lasso` looks after every message whether it touches something else by now, so it does not matter what moved: the pointer, the tracks, the zoom or the project. The panels are asked when it is let go. `web/lasso.js` tells of the pointer once a frame and past the host (as `quick.js` does), and goes on while `box` of the report is 2: the pointer rests at an edge.
- The keyframes on the timeline are in `lanes.blood`: marks on a selected clip, and under a clip with its lanes open (`Lanes.open`, key U) a lane for each setting that moves. `Row.base` is then the height of the clips and `Row.height` that and the lanes. The marks are drawn over all rows (`draw_marks_over`), since one at the end of a clip reaches past it; the ground of the lanes and the curves of what moves by itself are in the row. Nothing of it is in the project, and what is done to keyframes is one message, `animation.marks`, which names them by setting and tick. While marks are picked, Delete, copy, paste and the nudge keys are about them.
- An arrow that moves something (`nudge.blood`) keeps its step open until the key is lifted: `web/keys.js` says `keyHeld` before each press and repeat and `released` at the end (a nudge without that, as from a menu, is a step at once), and every repeat is worked out from where the key was pressed.
- In and Out (`Editor.marks`) are the person's, not the project's: no step, no undo. Pressing I or O on the frame where it is takes it away.
- `Editor.look` runs after every message and looks again only at tracks that changed.
- A held clip or note is worked out from where it was at the press: it is the open step of the `Client`, which each move does anew. So is a text that is typed. The toolkit sends the moves to the element of the press, so that one must stay declared (`draw_grip`).
- Blood never adds letters up. A text on the canvas goes through `say`: the page tells how wide the whole text is (`widths.blood`, `web/widths.js`) and cuts what does not fit (`web/draw/cut.js`). A time goes through `say_time`, measured once for every time of its form. `tell` is for a name only a screen reader gets.
- The toolbar, the way back, what is selected, a menu and a dialog are lists of parts (`parts.blood`). The page builds them as its own elements (`web/chrome.js`, `web/chrome.css`) in rooms the window keeps free (`BAR_SLOT`, `PATH_SLOT` and those of the frame), and answers with `News.Press` and `News.Typed`. A test in Blood reads the lists (`Editor.lay_out`) and says what the page would say: `p.tool`, `p.command`, `p.says`, `p.type_in` in `page_tests.blood`. Where a button is and what a screen reader hears, only the browser check sees (`check/subjects/chrome.mjs`).
- The panels of the features: `panels.blood` asks the open ones after every message that changed the project, the selection or the playhead, through a session of its own (`Editor.read`), so that the page never hears of it. The answers go to the page as they came and `web/panel.js` draws them. A slider that is dragged is `cancel`, `begin` and the message again for each value, and a plain message at the end.
- News for the person (`Editor.note`) shows over the timeline for eight seconds; then the page empties it, so that the same news can come again.
- Without a graphics card only the places where a frame differs from the one before are drawn again (`web/draw/changes.js`). `editor.drawWhole()` draws all of it, and a check compares the two pictures.
- A control that shows no name, or only a part of it, says its name in a tip (`web/tips.js`).
- A switched-off button is not among the controls of the page. In a check, ask `page.offers(name)`.
- What a panel's message wants from outside the project (`wants.txt`) is told by `web/wants.js` and goes in through `wants.blood`; `check/wants.mjs` compares. A press that has to hear a clip first or needs a picture out of a video answers `needs`, and `web/needs.js` does the rest; a part with `play` is played by `web/watch.js`. 3D models lie on the timeline as clips the package `model` reads: `web/shape.js` tells what is in their file, `web/space` draws them (three.js comes with the first one), and what neither page nor package knows, as the shake of a video, the server works out (`asked` in `POST /given`). Moments have no tab: they stand in the panel of the files and over the settings (`guests_of`), as cutting out does among the effects, and `web/chrome.js` puts "moments " or "cutout " before the keys of their parts there. Work that takes minutes has a card over the settings (`web/aside.js`): captions from speech (`web/captions.js`) and cutting out (`web/cutouts.js`).
- A file that is brought into a server's project is sent there (`takeIn` in `web/projects.js`), and every page hears of it as `files`. One with the name and the bytes of a file that is there already is not kept again (`bring`, `once=1`); a file that is turned into another kind on the way, as a GIF is, is not recognised.
- A font file is a file of the project (`what` is "font", `font` what it says of itself). `web/wants.js` gives those to `web/fonts` and tells the packages which families are here besides those of the editor ("fonts"). A press on its tile is `text.typed` with the key "font". What `text` keeps for the person beside all projects, its styles ("library.text") and own templates ("templates"), is told there too, and a template comes whole ("template_file") for the press on it.
- What holds until it is told anew goes through `tellLasting` (`web/wants.js`): what the recorder of a voice does, and what a search for sounds found (`web/finding.js`). A window that starts again hears it again, another project does not.
- Shapes drawn over the preview (the part `draw`): `web/drawing.js` lies over it for one drag and gives the panel both ends of that; meanwhile `cover` in `web/over.js` keeps the handles away. The tiles of shapes are painted by `web/tile-shapes.js` with the drawer's own code for graphics, on a 2D canvas.
- A note is about a moment, or a range (the time to the playhead, else to Out, else two seconds; its end is dragged on the ruler). It can have a box of the picture: `web/note-box.js` lets the person draw it with `web/drawing.js`, sends both ends as `note box`, and shows `Laid.boxed` while the note is selected and the playhead is in its time.
- A tile without a picture of its own gets one of what a press on it does (`web/tried.js`), and a transition plays there under the pointer. A 3D model is drawn once for its tile (`web/model-picture.js`), when the tile is seen first.
- Two presses on a text in the picture: one types in it there (`web/type-in.js`). The letters that are seen are the film's. `Show.typeIn` has the module give that text whole (`Picture.typed_in`), and `Texts.written` says where each letter was painted, so the caret stands right in a turned text, in Arabic and where a long line breaks by itself. A field that nobody sees takes the keys, the input method and the steps back inside the typing; what it has goes to `text.typed` with the key `words`, held until the end, as from the field beside the preview. An empty text is no text for the project: the picture shows it empty, and it goes (`News.TakeAway`) when one is done. Letters in 3D, a text in an open 3D scene, one that runs along or whose words change by keyframes, and a preview without a graphics card have the field beside the preview (`openWords` in `web/handles.js`), a template the field of the text that was pressed. Over the keyboard of a phone the picture gets the height of the tracks (`News.Writes`).
- What a panel draws over the preview (the parts `area` and `pick`) is in `web/over.js`. `web/placed.js` reads from the frame where the picture of a clip stands, turned and scaled as it is.
- `web/recording.js` gives the recorder (`web/voice`) this page. It ends a take when the playhead is not where the clock says, so a new way to move the playhead needs nothing.
- `post` in `web/projects.js` sends a message of the page as the person's step, with what the server gives for it. It asks again as long as the server answers that it is still fetching. `error.refused`: the same comes the next time.
- The sound of the preview goes to the meter first (`web/levels.js`) and then through its volume (`Screen.mute`). A bar has the meter where its list has the part `levels`.
- The export: the scene is the one that is seen (`where().scene`), a cover is offered as a PNG, and `web/export.js` asks the package `export` for the plan and `Screen.export` writes the video, from a window of its own with the project as it was (`frozenFilm` in `web/bridge.js`), so that the person can go on. `web/look-first.js` has short words for each kind of finding of `export.check`: the lines of the package are for an agent. After an export the window says that the file is ready (`showReady` in `web/export.js`): it plays it, looks through all of it, goes back to the settings, or makes an empty cut with `scenes.new`. A film of 150 MB or more that goes among the downloads lies in a file of the browser's own until then (`web/export-room.js`), not in the memory. By itself it only looks for what is not as on the timeline (`Show.look`); asked for, it goes from end to end and tells of meant black and silence too (`whole`). "Keep my computer usable" is `gently` of `Show.export`. Without its sound a film is planned with `sound: false`. What is listed in `STAYS` is there again for the next export, also after the page was loaded again; the size, the frame rate, the name and the part belong to one project. While one is written its button in the head says how far it is (`onExport`). The window offers the formats that `web/sources/show.js` lists in `FORMATS`, and only MP4 while there is no list. Below them stand the two other editors: `handover.write` gives the timeline as a file, and the window shows what does not go along.
- Work nobody waits for asks `web/quiet.js` for a moment: small pictures of strips, tiles and compound clips, the picture of the project and the sounds on the clips come after the first picture of the preview, none while the film plays, and on a slow computer none under the hand. Who draws several pictures of one film takes `stills` of the preview, not `still` again and again: with 3D in it each beginning costs more than the picture.
- A slow computer is checked by what is done and how often (`check/subjects/weak.mjs`), not by the clock. To look for yourself, slow the processor of the page with `Emulation.setCPUThrottlingRate` and run all on two cores (`taskset -c 0,1`); never with `Network.enable` or a throttled network, which floods a page that reads large files with thousands of messages and measures only that.
- The bin: `web/bin.js` with the files, `web/folders.js` with the opened folders (`/folders`; the key of a file there is `at:PATH`, and it is brought in before it is placed), `web/tile-menu.js` with the menu of a file. All of it goes through `askMedia` in `web/projects.js`, and the list of the server decides afterwards what is there and what it is called.
- Copied clips: each copy is kept in the browser (`web/carry.js`), so every other window of it can paste them. The editor only knows that the last copy was `elsewhere`, and asks the page to `bring` it; in another project the server brings the files along first.
- After the server was away (`web/back.js`): files, fonts, film strips and waves that could not be read meanwhile are read again when the seat says "online". Whoever keeps that something failed has to be told there.
- Files that are missing: `web/missing.js` names them on a card at the edge when a project opens, once for each, and the bin has them before the rest. The list is the server's (`missing`) and, for an old project that came without its bin, what `media.lost` says in the page. The page tells the editor which they are (`media` in `web/wants.js`), and `editor/missing.blood` stripes their clips and counts them. A project that is brought over keeps the name, length and words of a file that was missing there too (`server/takeover.js`).
- Giving them back, and newer versions: `web/again.js`, from that card, from the tile, from the menu of a clip and from the menu of a folder. A file the person chooses is sent with `PUT /media/PROJECT?found=ID`, and a project kept in the browser takes it itself (`gave` in `web/alone/keep.js`). A `media.found` of the page goes through `Agents.foundFor`: a refusal has the files it may be as data (`may`), which a file of another length in bytes is asked about too, a yes has the others of the folder that came back (`also`) or may be it (`left`). `stamp` in the server's list changes when another file is under the same id: the page then takes the file anew, under another address, so that nothing it read of the old one stays.
- The whole script with a new voice: the card of the script reads it in one go (`web/voice/lines.js` leaves a mark at each line) or takes a file, and `web/new-voice.js` tells what changed, plays the joins and turns single lines back. All of it is one step of `sound.script`; a line that is turned back takes that step back and does it again without the line.
- Before it is placed: a double press opens a video or a sound of the bin in `web/trimmer.js`, over the preview, with its words where it has any. "Add part" goes the way of every other file (`placeFile`), with `News.Part` before the file is told as open; "Add all" leaves that out. The "+" of a recording of five minutes or more opens it there too, and one that is dragged goes in whole. An end that is dragged stops one picture before the other; I and O push the other mark to the end of the file. Its sound is drawn from `web/waves.js`, like that on the clips.
- A 3D model opens in `web/model-view.js` instead, or from its menu: turned with the pointer or the arrow keys, nearer with the wheel or + and -. It is drawn by a `Painter` of `web/space` of its own, which goes when the window does. "Add" sends `News.Seen` before the file is told as open: the side it was seen from and its animation become settings of the clip (`turn_as_seen`), how near one looked doesn't. A model that can't be drawn there, as without a graphics card, can be added all the same, as its file has it. One card at a time stands over the preview (`takeOver` in `web/stand.js`). The button "3D" in the bin is there while the project has a model.
- A game above and the face below, by hand: the part `"face"` of a panel opens `web/halves.js` over the preview, with the whole picture of the clip at the playhead (`withFrame`, so it needs no graphics card) and a box to draw. Its text goes as `place.typed` and becomes one `place.halves`. What follows a clip afterwards is worked out in `timeline/twins.blood` and added by `core` to every step, a message, `run` or the `end` of a drag.
- What a clip shows of itself: `editor/insides.blood` gives every scene that a compound clip of the open scene shows its numbers, a picture for each half second (240 at most), by its place in the project, and every look of a shape one number. `Editor.insides_text` is the list, which the page fetches before a frame is drawn only when it is another one. `web/insides.js` draws a picture of a scene from a copy of the project (`frozenFilm`) the first time it is seen, and only after 0.7 s without a hand on the page and while nothing plays; the copy goes 2.5 s after the last. After a change in the scene, or in one in it, the old pictures stand in until the new ones are there, and only those in view are made. A piece of a multicam clip shows the pictures of its recording. On a clip stand, before its name, a wand when it has effects (a press chooses the clip and opens them) and the shape; on a phone also a diamond when it has keyframes, which has a button at the right elsewhere. The parts of a transition have slanted lines.
- The sound on the clips: `editor/waves.blood` gives each clip in view numbered pictures, 128 points wide, some for every step of the zoom, and new numbers when anything it shows changes. After every step, before the frame is drawn (`beforeDraw` in `web/bridge.js`), `web/clip-waves.js` asks what is new: it comes as sounds with their points of gain and media time, from the same code as the preview, so trims, speed, backwards, volume and fades need nothing of their own. A picture is made when it is drawn for the first time, in the pixels of its place. How loud a file is comes from `web/waves.js`: a worker hears each file and audio track once, newest first and none while it plays, and keeps 200 tops a second in this browser under the address and the `ETag` of the file. `editor.waves` counts the files for the checks.
- The picture at the playhead (`web/still.js`): saved or copied, and one switch for its background, which the module shows in the menu (`Editor.clear_ground`) and the export window turns too (`News.Ground`). The drawer leaves the background out (`transparent` of `Show.save`); a compound clip keeps its own.
- Replace a clip's file: the module asks with `swap picture ID` or `swap sound ID`, the page shows the files that fit (`web/swap.js`) and answers `News.Swap`, which goes to `place` as something typed. A tile let go with Alt is the same news with a point in place of the id.
- Freeze frame (`editor/freeze.blood`): the module asks with `freeze {clip, media, second, at}`, `web/freeze.js` has the server take the picture out of the video, or takes it itself, and answers `News.Still`. The clip stands still from there for two seconds, as one step.
- Paste settings (`editor/like.blood`): the module says which groups the copied clip has something in, the page asks (`web/like.js`) and answers `News.Like`. Only settings that aren't as usual come along. The speed goes first, because the length says which keyframes fit.
- Fonts: a text whose font is not here says so, and "Get it from Google Fonts" has the server fetch that family (`server/fonts.js`); nothing is fetched without that press. Only a project that is taken over from the editor before this one gets its fonts by itself: 20 families and 200 MB at most, and none when the disk has less than 2 GB free. A line says which came. An export keeps the fonts it began with (`keepFonts` in `web/wants.js`) and names the missing ones. What leaves the computer is the name of the font and nothing else, to fonts.google.com; the files come from fonts.gstatic.com. No key. They stay in `<root>/.library/fonts/`, for every project, each family with its licence, and no network is needed afterwards. With `BLOOD_FONTS=none` around the editor nobody is asked.
- Icons: `web/icon-window.js` looks for one in Lucide through api.iconify.design, which gets the words that are typed and the names of the icons whose pictures are in view or that is picked; the window says so. Its drawing goes into the clip (`shapes.icon`), so the film needs no network afterwards.
- Several files of Media (`web/choosing.js`, and what is chosen in `web/chosen.js`): Ctrl and Shift with a press or an arrow key, Ctrl+A, a box over the empty ground, and under fingers "Choose several" in the menu of a file and then taps. The page alone knows what is chosen; what can't be seen, in a folded folder or beside a search, is left out of what is done. A drag carries `keys` beside `key`, and all files of it share the number of one drop (`placeFiles` in `web/bin.js`), so they go in one after another, in the order of the bin, as one step. After a drop on the timeline nothing is chosen and the keys are the timeline's; Ctrl+A is the files' only once one is chosen.
- Files that are removed (`web/removing.js`): all that are chosen go in one request, `take` of `Agents.takeFor`, so another project that is opened meanwhile loses nothing. Those that clips use stay, and a line says how many clips that are. The others lie aside like everything that is thrown away (below), and come back to the place in the list they had.
- Recordings of the bin as one multicam clip (`web/recordings.js`): chosen there, or ticked in a window. `News.Cameras` puts them behind everything else, lines them up, makes the clip and brings it to the playhead, all in one step.
- What a setting does by itself stands beside it in every panel: the field `moves` of a number or a colour (`web/moves.js`, `animation/moves.blood`). Its presses go to `animation`, whichever panel it stands in.
- Escape lets go of one thing at a time (`declare_keys` in `view.blood`): what is under way, the selection, and with nothing of that left the open compound clip (`Editor.leaves_scene`). What the page alone knows goes first: a drag in the picture, the full screen (`web/keys.js`), and the free view of a 3D scene once nothing is selected (`web/scene-hands.js`). A new thing that Escape should end stands before these.
- At the very end of the film its last picture stays: `Editor.seen_at` for the interface (`seen` in the report), `tickOf` in `web/sources/show.js` for the drawer. The playhead itself stands at the end.
- The handles of an open 3D scene have keys: tools named `space-…`, which `Command.InSpace` hands to the page. In a flat scene they do nothing.
- Cameras (`editor/angles.blood`, `web/angles.js`): the row under the preview is about the multicam clip at the playhead. The digits are tools only in a 3D scene: the row takes them first while it is shown. A choice within a quarter of a second after the last one while it plays is for the same cut. Making such a clip has one way, from the menu and from the panel of the sounds (`sound.press` with `multicam`): the page hears the recordings first (`makeMulticam` in `web/needs.js`); where that isn't sure they stay as they stand, and a note says so.
- **What is thrown away is never gone at once.** One rule for files of Media, projects, templates, styles, curves, poses, lights, rules for the AI and takes of a voice that are in no project: it lies aside, one line offers it back (`web/removed.js`, also with Ctrl+Z as long as nothing else was done and the project is the same), the list "Recently deleted" in Storage and on the first page puts it back, and it goes for good when the person clears that list, or after 30 days (`DAYS` in `web/removed-lists.js`). `server/removed.js` says where each lies. Something new that can be thrown away uses that, and erases nothing by itself. What the server brought in for a step that came to nothing was never the person's and goes at once (`#takeOut` in `server/agents.js`).
- A file that is thrown away only goes from "files" to "removed" in `kept/media.json`, in one write. It keeps its id, so no new file gets that, and a step that plays it again brings it back (`Removed.stepped`), with the other takes of its voice. Where a step could not be looked at, the next look at the files of the project does it (`Removed.played`). On a full disk the copy beside that file makes the room for the write (`put` in `server/outside.js`), and a project or a template only gets another name. What a version in between wrote into `<project>/removed.json` is taken into that list once (`Outside`, `#withBefore`).
- What takes space: `web/storage.js`, from the gear. It measures when it is opened, and looks for files that are there more than once after the rest is shown (`?repeated=1`). What several projects share is told beside each, and counted once in the total. A project is deleted from there through `web/project-list.js`, with its question; its line names exported videos and earlier versions from 1 MB on. What a deletion could not remove then is a row with its own button.
- The page of projects: `web/project-list.js` with those of the server (`/projects?names=1`), or those this browser keeps when there is no server. The open project of a server has no Delete. `openProjectFile` in `web/projects.js` takes a `.json` and a `.bopcut`; the second goes to the server, or without one to `web/alone`.
- Without a server: `web/alone` keeps the projects and their files in the browser, `?here=` names the open one ([README](web/alone/README.md)). The page loads it only when the header `Server-Timing: editor` is missing.
- What a browser can not read goes to the server unread (`FOR_SERVER` in `web/open-file.js`), and the bin shows the name and kind of the answer.
- Videos from links: `web/links.js`, and `web/link-parts.js` for the rows of the parts and the lists one is picked from: what is said (`media.said` with `"person":true`) and where most people wrote in the chat (`media.chat`). Several parts are fetched one after the other and go on the timeline as one drop, when the last one is there. Of a stream that runs one press takes the end, from 30 seconds to 10 minutes, and ten minutes at a time are heard where there is a key for that; what it can give is asked again every minute, and once it is over its finished video is offered. The seconds of such a press are fixed then (`start` and `end`), and the server waits some seconds until the site lists them, and takes as much of them as the site still has (`near`); a stream that does not say when it began gets `last`, with a `press` that tells two apart. `web/coming.js` is the line at the edge for whatever is on its way. `web/full.js` follows the full versions that come after the small copies, each in its line: one ask is for all of them, because a browser has six connections to a server, and it begins nothing, so that what one tab stopped stays stopped. One of another length is not fetched again when the project opens: why is kept with the small copy. The window of the export can wait for those the scene plays, when all of them are on their way: the file is chosen at the press, because a browser lets a page ask for it only then, and the film is written when no clip of the scene plays a small copy any more. A link that is pasted with nothing to type in, or dropped, is fetched at once: whole, a small copy first, at the playhead or where it was dropped. Only a video that is too long for that and a stream open the window, as the field of the bin does. Pasted files go to the playhead too. Whether a link was copied only the browser's `paste` event says, so `web/keys.js` leaves Ctrl+V its own and pastes clips when no link came. After a copy of clips the page empties the clipboard, or an older link would win. What is fetched goes on without the window; a stop is asked for only when the ask before it is answered, or that one would begin it again. The server answers a page's ask about links after a second (`FOR_PAGE` in `agents.js`). Without a server a pasted link is answered with one sentence: links work in the installed version.
- Edits that wait: `review.waiting` says which, `Laid.staged` has them, `web/waiting.js` lists them under the button of the header. `News.PlayParts` plays parts one after another (`Editor.tour`); any other move of the playhead ends that. A reject takes the edit out in the same step (`rejectEdit` in `web/projects.js`): the server keeps in `kept/staged.json` which steps an edit was and tries their undo in a module of its own (`Agents.takenBack`). What could not be taken out stays in the list with the reason, and the header counts it.
- What is typed in a text of several lines is held as a slider is (`hold` with `typed` in `web/panel.js`): one step until the field is left, also with Escape; undo takes it back. Letters that are typed right after a text was added are its words (`web/type-next.js`). A number is shown rounded (`readable`) and keeps its value.
- `check/subjects/words.mjs` goes through the tabs and menus in both languages: what is the same in both has to be in its list, or be said in Indonesian.
- What an AI changed, clip by clip: `web/ai-changes.js`. "Undo all" is one step, `review.back_all`: the project from before the first change that is still open, with the edits of the person since done again on it (`review/without.blood`), so that order, tracks and times come back too. The clips the person changed too stay, and each of them asks. An edge that is held is let go when somebody else cuts that clip (`Editor.edge_lost`), and when the clip in the hand is deleted, the page says by whom (`deletedBy` in `web/projects.js`).
- While the person was away: `web/away.js`. The browser keeps when each project was open last, `review.since` says what an agent changed after that, and `web/changes.js` finds the parts that are different. The line counts those parts, so it says as many as "Play the changes" shows.
- Earlier versions: `web/versions.js`. A page waits for `seat.settled()` before it asks to keep one, since the server keeps what it has.
- What the page has to know: `Editor.report` after every frame, the frames and sounds of `film.blood` for the preview (`plays` where there is no WebGPU). What it tells is `News`. A new number in the report goes in `REPORT` of `web/bridge.js` too.
- The preview: `web/screen.js` shows the open scene with `web/sources/show.js`, and the playhead follows the sound. Every window of the module has a `Show` and a canvas of its own (`openFilm` in `web/bridge.js`). Without WebGPU `web/player.js` plays the files as they are. While it plays, a video whose picture is late has a small one of the timeline in its place (`nearestTo` in `web/media.js`); an export and a stopped picture never do. Where the computer is too slow for all of it (`isBehind` of the drawer) the interface hears four times a second where the film is, and before anything the person does (`playsAt` in `web/bridge.js`): so read the clock of the film, `screen.clock`, where a moment counts. The subjects `film`, `cameras` and `hearing` of the checks are the only ones with the real drawer.
- `?project=<folder>` opens `project.json` of a folder on the same server, with its files as `media.json` lists them (`web/projects.js`). `?shared=<id>` opens a project of the server of the steps.
- Every change of the project is a call through `Editor.session`: see "The interface on this host".

## The frame: `shell` and `editor/frame.blood`

- `shell` is data and rules without `ui`: the six editor styles (`styles.blood`: colours, sizes, where things stand, the order of the tools), the keys (`keys.blood`), the words (`words.blood`), the sizes of the places (`frame.blood`), the tabs of the bin (`panels.blood`) and a person's settings (`settings.blood`). `editor` applies it: `Editor.settle_in` makes the theme, the words and the keys from the settings.
- A new style is a function in `styles.blood` and its line in `KINDS`, `key` and `name`; its keys are a list in `style_keys`, its own names for things lines in `style_names`. Nothing else knows a style by name, and the page knows none: it gets colours and sizes as variables (`Theme.vars`).
- The own style leaves the timeline where it was before there was a frame, to the point: the header and the places come out of what was the preview's height. `DOWN` in the tests and `TRACKS` in the checks hold that.
- A text a person reads goes through `s.t("...")`, or `s.fill` for one with `{1}` in it. The English text is the key of the table, so a text that is not in it yet stays English. Reasons why `timeline` refuses are not in the table. Those of the server are in `web/refusals.js`, by the English line: `refusedFor(answer.why)` makes the error, with the server's own words in `error.english`. `server/tests/refusals.test.mjs` reads the server's code and fails for a line that is not there.
- Keys: `declare_keys` declares what `Editor.binds` lists, and the page passes on those of `Laid.keys` that the host does not (`web/keys.js`). A new tool with a key is a line in `own_keys`, its name in `tool_name` and in the table, and its message in `tool_msg` (`toolbar.blood`).
- A person's settings (style, language, dragged lines, changed keys) are one JSON text, `Laid.kept`. The page keeps it in the browser and tells it to every new window (`News.Settings`). Nothing of it is in the project. Changed keys are kept as changes against the style's keys, so they stay on top in every style.
- A place of the frame is a room the page fills, like the toolbar (`Room` in `parts.blood`, the slots in `frame.blood`). The lines between the places are on the canvas (`draw_hold`); what was dragged is kept as a part of the window, so it holds at any size.
- When `Laid.acted` goes up the page does what only it can: `act` is "file" (ask for a project file), "new" (the page in a new tab), "export", "record" (the key of the recorder) or "box" (a drag in the preview for the selected note).
- A drawing on a button is the page's own (`web/signs.js`). No file of another program is used.
- Not there yet: a tab whose feature answers no panel shows its name and nothing else. The server has no list of its projects, so the page of projects shows the ones this browser knows. The CapCut style's Indonesian names other than "Urungkan" and "Ulangi" are not checked against that program. Its keys A, V, P and N have no tool yet.

## Under fingers: `editor/phone.blood`, `editor/touch.blood`

- `web/hands.js` decides how the editor is held and tells it (`News.Hands`, before the settings of every new window), and gives the body the classes `fingers`, `phone` and `sideways`. Fingers: the browser's main pointer is coarse. A phone: fingers, and under 900 points wide or under 600 high. From 900 by 600 the ordinary layout stands, with larger buttons (`shell.for_fingers`). A mouse never gets any of it, however narrow the window is. The height is the most the window had at this width, so a keyboard turns nothing on its side. `typing` is a keyboard on a phone on its side: the header and the row leave their room to the field.
- On a phone (`shell.on_phone`) the preview is above, the timeline under it and a row of large buttons at the bottom (`foot_parts`, in the room of the toolbar, parts of the kind `large`). On its side the preview stands left of the timeline. The bin and the settings are the ordinary ones: `Editor.drawer` says which of them lies over the timeline as a sheet, `mind_drawer` when it goes by itself, and `web/sheet.js` pulls it down and shuts it with the phone's way back (`CloseWatcher`). The rows come before the sheet on the page there, so it lies over them and every card and the news over it. A menu and typing on the picture have that way back too: what was opened last goes first. So the end of a panel is never under the row of buttons, and the settings of another clip or tab begin at their top (`about` in `web/chrome.js`). `Laid.focus` can ask for a part of a panel ("part pace"), which the page brings into view.
- Everything that is only a key, a right click or a tip elsewhere has a way: the menu of the empty ground has what only keys do (`key_items`), that of a track its small buttons (`switch_items`), a long press opens the menu of a clip or a file, and "Select more" stands for Shift.
- One finger pulls the film under the playhead, which stays in the middle (`keep_middle`). That is the calmer way: the time that is seen is always at one place, the finger is never on it, and the view never runs after a playhead. So the scroll follows from the playhead and can be negative there. `Editor.aim` is the exact time while it is pulled, between two frames too.
- A window opens its project before it hears how it is held, so `take_in_hands` reckons the zoom once more. A fine trim from a clip's menu is the next drag of one finger (`data-hand` of the body).
- `web/touch.js` tells apart what fingers do and says it as `News.Slide`, `Slid`, `Pinch` and `Finger`; a short press goes to the host as a press of the pointer. It hears a finger before the host does. What is cut off (`pointercancel`, a third finger, another app in front) ends with `leave`, and everything is as it was.
- The browser gets no gesture of its own: `touch-action: none` on the body, and only what scrolls has its direction. A finger that shuts a menu lifts over what is under it, and the browser calls that a press there: `hands.js` lets a click pass only where the finger went down.
- Two fingers on the picture size the selected clip around its middle (`pinch` in `web/handles.js`). The first one lies on the picture, the second one anywhere beside it above the row with play. While a film is written the screen stays on (`web/awake.js`).
- The preview has at most two pixels for a point there, and its automatic quality begins a step lower on a phone (`weak` in `sources/show.js`).
- Its looks are in `web/phone.css`, which reaches nothing without those classes. `check/lib/hand.mjs` is a finger for the checks, through what the browser makes of touches itself.

## Text and controls are the page's

The toolbar, the way back, what is selected, menus and dialogs are lists of parts (`parts.blood`) that the page builds as its own elements. A second way was tried next to it and taken out: the toolkit laid the same lists out as boxes, and the page put its text in them. Measured on GitHub's machine in one run, before it went:

| | Boxes of the toolkit with text of the page | Elements of the page |
| --- | --- | --- |
| Looks; Arabic, Hindi, emoji | the same picture, to a few pixels | the same picture |
| Text | Blood needs the width of every whole text first: a guess, the page's answer, a second layout | the browser lays it out. Blood never hears a width |
| A screen reader | 23 controls. A switched-off button is not there, a menu is not called a menu, a dialog is called "Dialog" | 25 controls, 2 of them saying they are off; a toolbar, a menu called "Clip", a dialog called by its title |
| Keys | Tab 20 times to a clip | Tab once to the clip, 5 more to its name; arrows move in a menu; a dialog keeps the focus by itself |
| Scrolling 3,000 clips | work 2.6 / 4.0 / 6.2 ms a frame (middle / 95% / worst) | 2.1 / 3.5 / 6.5 ms |
| Code | marks in the text sizes, a measuring round trip, a layer of text elements, mirror buttons | one list as JSON, one style sheet, and elements the browser already knows how to work |

What the page's way costs: its looks are a style sheet (`web/chrome.css`), fed by `Theme.vars`, so a colour is in the theme but a distance can be in two places; and a test in Blood can't see where the page put a button.

Texts inside the timeline (names of clips and tracks, times of the ruler) stay on the canvas: an element of the page can't lie between the things drawn there, over a clip and under the playhead. The browser still shapes them, and the page measures and cuts them whole.

## Steps: several writers on one project

A person's tab, a second tab and an agent are writers. Each sends steps to one `Log`, which puts them in an order; each follows that order with a `Client`. No network and no files here: the log takes and gives text.

| File | What it has |
| --- | --- |
| `step.blood` | `Step`, `Mode`, and how a step is judged against the project |
| `wire.blood`, `wire_read.blood` | The JSON of a step and of each edit, format `STEP_FORMAT` |
| `log.blood` | `Log.propose(text)` answers `Accepted`, `Known`, `Refused`, `Gap` or `Bad`; `since`, `forget` |
| `client.blood` | A writer's side: `run`, `undo`, `redo`, the open step, `receive`, `refused` |
| `history.blood` | What a writer can undo and redo, as text |
| `packed.blood` | That text in a sixth of its room where it is long: a cut that closes up two hours has an edit for every clip |
| `room_tests.blood` | A log with several writers and mail in any order, for tests |

- A step is `writer`, `seq` (that writer's count from 1), `base`, `label`, `mode`, `origin`, `edits` and `back`. Its id is `writer#seq`.
- `back` is what the step says it replaces: for each edit, the edit that takes it back as the writer saw it. The log applies an edit, gets the reverse it sees, and compares the two as text without the wishes.
- Only that decides. `base` (the last step the writer had seen) is used to name who changed something since, never to refuse.
- `Client.run` applies at once and keeps the step as unanswered. `receive(number, text)` takes every step of the log in its order: the own unanswered steps are taken back, the log's step is applied, the own ones are applied again. `refused(seq, why)` takes one's own step back for good.
- A step that is sent twice answers `Known`; one that skips a count answers `Gap` with the count wanted. So sending again is always safe.
- `Log.forget(number)` lets go of the steps up to a save. The log still knows the last count of each writer.
- `Client.alone(project)` is a writer without a log: steps and undo for one page, tests and tools.

### What a step meets

| Case | Strict | Forced |
| --- | --- | --- |
| The field is not what `back` says | Refused with `Changed { what }`, the writer in the way, and the reverse as it is now | Applied; the answer lists what it wrote over and whose it was |
| The clip, track, note, scene, effect, mask or keyframe is gone | Refused (`NoClip` …) | Refused the same way |
| The clip went to another scene | It is gone from the scene the edit names: refused | Refused |
| The clip went to another track | A change of a field applies: the track is no part of it. Moving or removing the clip is refused, as its track is not what `back` says | Applied |
| The thing was replaced under the same id | Judged field by field like any change | Applied |
| A new thing's id is taken | Refused (`IdTaken`) | Refused |
| One edit of several is refused | The whole step is refused; `at` says which edit | The same |
| A clip the step put on a track or moved in time ends on another clip of its track (only a log with `keep_apart`, which `core` turns on) | Refused with `Over { clip, other }` and the writer whose step put the other one there | Refused the same way |
| The place for a new thing is gone | It goes last | It goes last |

- **A refused step of a person.** The page takes its own version back, with the steps made after it that no longer fit, and `Outcome.refused` holds the label and the reason to show.
- **Undo** is a new step of the same writer: its edits are the kept `back`, and it says it replaces the kept `edits`. Redo is the other way round. The caller picks the mode; strict is the safe one.
- **Undo across writers.** When another writer changed the same field since, a strict undo is refused and the step stays in the history. The person can undo by force, or `History.skip()` it: older steps can then be undone, strictly, and the skipped one stays done and in its place, with a mark (`Kept.passed`). When nothing else is left the marks go and it is the next again. Redo has the same (`skip_redo`): a step that can't be done again never stands before the person's own. The editor does both by itself and says why.
- **When the log refuses an undo** the step goes back to its place among the others, by its number (`Kept.at`), and is passed over: asked again the log would refuse it again. That holds also when a new step came meanwhile, which empties what can be redone (`History.cleared`).
- **What a page missed while it loaded again** (`Client.missed`, the call `missed`): the seat asks the server for the steps after the last one the page before had, and the history learns of them in the log's order, with what takes each back as the log applied it. An own step that the server refused meanwhile is taken up once more and refused, so that the history has it as it is.
- **After a gap** (`History.after_gap`, `setHistory` with `"gap":true`): a writer that loaded the whole text again may have missed steps. What its history has is then undone strictly, a person's own steps too, so that nothing it never heard of is written over.
- **Undo of what an agent did.** A writer that is no agent (`is_agent`) keeps the steps of the agents in its history too, where the log has them: before its own steps that still wait. The first step of a call names nothing, the others say with `turn` which was the first, and those that stand side by side become one (`history_came`; the id is then "agent#5-7"). `Client.begin_turn`, the call `turn` of the host, begins a call (`Agents` does it before each). The undo is a step of the person with `"undo":"agent#5-7"`, strict in every case. The agent, and a second tab of the person, take what it names out of what they can undo (`History.taken`) until somebody does it again. An undo or redo of the agent itself is one more thing that happened. When an undo is refused, the editor says why and passes over the step (`Editor.undo`).
- **One step out of the middle** (`Client.undo_step`) is the same undo with the same rule: its `back`, strict against what it made. What a later step changed too is refused, and `Client.changed_by` names that step. Clips that would lie on each other afterwards, or a gap, are for the log to refuse, as after any step.
- **Undo after a forced step.** Undoing the forced step puts back what it wrote over, and then the other writer's undo is exact again. Before that, the other writer's strict undo is refused with the reason.
- **Undo of a removed clip whose track is gone.** The reverse of a removal carries the track without its clips and where it was (`home`). The undo brings the track back with the clip; redo takes both away again. The main track can't be removed, so its clips need none.
- **A drag** is an open step: `begin`, then `again` (replace what the drag did so far) or `extend` (add to it), then `end` or `cancel`. Only the open step is touched by these. It is not sent before `end` and follows other writers' steps while open. When its clip is deleted meanwhile, the open step is dropped, `Outcome.open_lost` holds the reason, and `end` gives nothing.
- **Two tabs of one person** are two forced writers. The last one wins and is told what it wrote over.
- **Clips of one track stay apart.** Two writers that each make room for themselves fit field by field and can still end on each other: both cut one clip at different times, both move a clip to the same free place, one undoes a removal where the other put something since. Only the log sees that, so the log refuses the step that would leave a clip it placed (inserted, replaced, moved to a track, or changed in start or length) on a clip it did not lie on before. Where a step passes through on its way does not count, only where it ends. Clips that lay on each other in the file may stay so and be changed. The rule is `Log.keep_apart`; a writer's own side does not check, the log's word decides.

### The step as JSON, format 1

Frozen. A change that an older reader can't ignore raises `STEP_FORMAT`; a reader refuses a higher number by name. Unknown keys are ignored, an unknown `do` or `set` is refused by name.

```json
{"v":1,"writer":"tab-1","seq":3,"base":17,"label":"Rename","mode":"forced","undo":"tab-1#2",
 "edits":[{"do":"setClip","scene":"s-main","id":"c-image","set":"name","to":"B"}],
 "back":[{"do":"setClip","scene":"s-main","id":"c-image","set":"name","to":"Photo"}]}
```

`mode` is `strict` or `forced`. `undo` or `redo` holds the id of the step it takes back or makes again; a fresh step has neither. `after`, when it is there, is the count of the writer's oldest step that waited for its answer when this one was made. `turn` is the count of the first step of the same call of a program, and `by` what that program is called; both may be missing. `back[n-1-i]` belongs to `edits[i]`.

| `do` | Keys |
| --- | --- |
| `insertScene` | `value` (the scene), `before`, `keys` |
| `removeScene` | `id` |
| `replaceScene` | `id`, `value`, `keys` |
| `setSettings` | `value` |
| `setName` | `name`, `auto`: whether it only has the name of its first file |
| `openScene` | `id` |
| `setData` | `key`, `to`, `at`: what a package keeps in the project as a whole (`packageData` of the file). Without `to` it is taken away |
| `insertClip` | `scene`, `track`, `value`, `hint`, `home`: `{value, layer, before}` |
| `removeClip` | `scene`, `id`, `andTrack` |
| `replaceClip` | `scene`, `id`, `value` |
| `moveClip` | `scene`, `id`, `track`, `hint` |
| `setClip` | `scene`, `id`, then a change of the clip |
| `insertTrack` | `scene`, `value`, `layer` (`overlay` or `audio`), `before` |
| `removeTrack` | `scene`, `id` |
| `replaceTrack` | `scene`, `id`, `value` |
| `moveTrack` | `scene`, `id`, `layer`, `before` |
| `setTrack` | `scene`, `id`, `set`, `to` |
| `insertNote` | `scene`, `value`, `key`, `before` |
| `removeNote` | `scene`, `id` (the note's key) |
| `replaceNote` | `scene`, `id`, `value`, `key`, `only`: `"place"` when only the time, the duration and the clips of `value` are taken. A reader from before takes all of it |
| `setScene` | `scene`, `set`, `to` |

A change of a clip:

- `"set":NAME,"to":VALUE` for `name`, `start`, `duration`, `trimStart`, `trimEnd`, `sourceDuration`, `hidden`, `locked`, `sourceAudio`, `group`, `agentId`, `humanFields`, `transitionOf`, `transitionFrom`, `captionOf`, `attached`, `retime`, `content`. `null` empties a field that may be empty.
- `"set":"param","key":K,"to":VALUE,"at":N`. Without `to` the setting is taken away; `at` is a wish.
- `"set":"animation","path":P,"to":CHANNELS,"at":N`, all keyframes of one setting. Without `to` they are taken away.
- `"set":"effect"`, `"mask"` or `"key"` with `"item":"insert"` (`value`, `before`), `"remove"` (`itemId`) or `"replace"` (`itemId`, `value`). A keyframe also has `path` and, for a value with parts, `part`.

A track's `set` is `name`, `muted`, `hidden`, `locked` or `audioFx`; a scene's is `name`, `kind`, `space`, `canvas`, `origin`, `angles` or `template`.

- `value` is the record as the file writes it, with one addition: `"~tail":1` (or `0` for a record that was never in a file) stands before the fields the record's file does not have. So the reader holds the record with the layout its maker has, and both save the same bytes after any later edit. The marker never reaches a file.
- `openScene` is never refused: a scene that is not there counts as none, and readers take the main one. Which scene was open before is left out when two edits are compared, so two writers may each open another.
- `hint`, `before`, `at`, `home` and `andTrack` are wishes or help for undo. They are left out when two edits are compared.
- `keys` and `key` carry the keys of notes that have no id. They are written only then.

### A new kind of edit

It touches five places in `project`, and its tests:

1. The variant, in `edit.blood` or `change.blood`.
2. Its arm where edits are applied; it returns its exact reverse.
3. Its arm in `wire.blood`.
4. Its arm in `wire_read.blood`.
5. `Edit.thing` and `Edit.part` in `step.blood`: what it names when a step is refused.

Then the generator in `writers_tests.blood` and one line in `edit_tests.blood`. `Log`, `Client` and `History` don't change.

### Cost

Measured in the VM on 3,000 clips, held by `@budget` in `size_tests.blood`:

- One edit and its undo, already read: under 3,000 steps, at most 40 allocations. The same after tracks came, went and moved.
- The same through `Project.apply`, written and read as JSON: 20,000 to 40,000 steps, at most 40 allocations.
- Neither grows with the number of clips. A step's JSON is its edits only, never the project.

To measure natively (`speed_tests.blood` needs Clang): `Client.run` of a one-clip edit; `undo`; `receive` with 1, 10 and 100 unanswered steps, as each step of another writer makes the page read and apply those again; the comparison of a clip with many keyframes when it is removed; `Log.propose`.

## The module of one project: `core` and `web/host`

`core.Session` holds one project as a writer (`project.Client`) or as the log (`project.Log`). A host outside wasm memory sends a call and reads the answer; it never reaches into the project. `core/exports.blood` is the module: `core_open`, `core_call(handle, bytes)`, `core_answer(handle, room)`, `core_close`, `core_format`.

A log puts a file right once, when it opens it before any step (`project.open_first`), and so does a tool alone. A writer gets its text from the log and opens it as it is, and so does a log that opens its own save. A repair made later, in one copy only, would leave that copy with other lengths and keys than the rest.

### Calls and answers, format 1

One line of JSON, a line break, then bytes that are passed on as they are. The answer has the same form.

```
{"v":1,"do":"run","label":"Rename","mode":"forced"}
[{"do":"setClip","scene":"s","id":"c1","set":"name","to":"B"}]

{"v":1,"ok":true,"seq":4,"send":[[4,212]],"writer":"tab-1","seen":12,"next":5,"waiting":1,"open":false,"quiet":false,"undo":"Rename"}
{"v":1,"writer":"tab-1","seq":4,…}
```

| `do` | First line | After it | The answer |
| --- | --- | --- | --- |
| `open` | `as`: `writer` (`writer`, `seen`, `next`), `alone` (`next`) or `log` (`last`, `answered`) | the file's text | where the project stands |
| `close`, `state` | | | |
| `save` | `length`, `settled` | | the file's text after the first line; with `"length":true` the length of the project is worked out in it, as the one who stores the file wants it: no edit keeps that length, so a writer's plain text says the one it was opened with; with `"settled":true` it is the project without the step that is open, as a drag that is not let go of |
| `run` | `label`, `mode` | a list of edits | `seq` |
| `undo`, `redo` | `mode`; for `undo` `step`: the count of one step to take back, and the later ones stay | | `seq` when there was a step. In a refusal of one with `step`, `later` is the step of this writer that changed the same since |
| `past` | | | `done` and `undone`: the last 30 steps of the history, the next one to undo or redo first, each `{"step","label","about"}`, and `"by"` for what a program did, with the ids of the clips it changed |
| `skip`, `unskip`, `skipRedo` | | | `done` |
| `turn` | `label`: what the program is called | | A call of a program begins: its steps are one thing to undo for a person |
| `begin` | `label`, `mode` | | |
| `again`, `extend` | | a list of edits | |
| `end`, `cancel` | | | `seq` for `end` |
| `receive` | `number` | a step of the log | `told` |
| `refused` | `seq`, `why` | | `told` |
| `takeUp` | | a step this writer made before it was loaded again | |
| `history` | `packed`: long lists of edits may come packed (`project/packed.blood`), for the journal alone | | the history as JSON after the first line |
| `missed` | | a list of steps of the log | |
| `setHistory` | `gap`: the project has steps which the history knows nothing of | the history | |
| `propose` | | a step | `answer`: `accepted` (`number`, `overwrote`; the step follows as every writer gets it), `known`, `refused` (`at`, `why`, `by`, `now`), `gap` (`want`), `bad` (`why`) |
| `since` | `number` | | `first`, `steps`: `[[number, length], …]`, the steps follow |
| `forget` | `number` | | |
| `pass` | `writer`, `seq` | | |

- A writer's answer ends with where it stands: `writer`, `seen`, `next`, `waiting`, `open`, `quiet`, and the labels `undo` and `redo` when there are any. The log's: `last`, `first`, `answered` as `[[writer, count], …]`.
- `send` is `[[count, length], …]`: the steps this call made, which follow the first line one after the other. They are handed out once.
- `told` is a list of `{kind, label, why}` with the kinds `refused`, `setAside` and `openLost`.
- A failed call has `"ok":false`, a `kind` and a `why`: `call` (no JSON, an unknown name, a newer `v`), `closed`, `damage` (the file), `refused` (the edits; with `at` and `now` for a step), `lost` (this copy can't follow the log: load the project again).
- Nothing a caller sends makes the session trap, and the same calls in the same order give the same answers. The host's journal rests on that.
- A new call is an arm in `Session.act`, a row here, and for the host a method. A call that changes nothing goes into `READS` in `host.js`; every other call is kept in the journal by itself.
- A frame or the sounds of a moment will be an arm that ends in `Session.say_bytes`: the answer's first line says `of` and `bytes`, and the bytes follow untouched.

### The host

| File | What it has |
| --- | --- |
| `message.js` | A call's bytes, an answer's first line and body, the format number |
| `module.js` | One running module: `call`, memory grown ahead, the trap record, `compile` with the build's hash |
| `journal.js` | The calls that make the project again |
| `host.js` | `Host`: open, the calls of a writer and of the log, and what happens after a trap |
| `crash.js`, `crash-test.mjs` | The crash file, and the test that plays it in the VM |
| `keep.js` | A writer's history and its unanswered steps in the browser's storage while the page loads again: written when the page goes (`pagehide`), used when the project is still on the same line of steps. The newest steps, up to a million letters. What waits for the server for a second or longer, as while its disk is full, `web/left.js` keeps in `localStorage` with the writer's name, and the next tab that opens the project and owes nothing itself goes on as that writer, when no page holds the name any more: so it is there when the tab was closed or ended meanwhile. It stays kept until the server has all of it, and goes when the project is deleted |

- **The journal** is the calls that opened the project (`open`, and `setHistory` for a writer) and every call since that changed it, as bytes. Played into a new module it gives the project back, with its history and the steps that wait for the log. Of a drag only the last `again` is kept.
- **It shrinks.** A writer's host cuts it when nothing waits for the log: the text, the counts and the history become the new start (`checkpoint`, by itself after 256 calls). The log's host cuts it by number: `save()` gives the text at step N, and `saved(save)` after the text is stored drops the steps up to N from the journal and from the log.
- **After a trap** the host reads the module's record, makes a crash file, starts a new module and plays the journal.
  - A call of the person that trapped while it was applied is left out, and only that one: `kind: "trap"`, `leftOut: true`, and `tell`, one line to show.
  - `receive` and `refused` hold the log's word and are never left out. When one traps the answer is `lost`: the caller gets the log's text and calls `reload(text, seen, answered)`.
  - A step that traps in the log is answered `bad` and counts as answered (`pass`), so that its writer goes on.
  - A trap in a read, or outside the calls (`recover`), leaves out nothing.
  - When the journal itself doesn't play, the host is `broken` and says so on every call until a new `open`. That should not happen: the same calls played before.
- **`reload`** keeps the writer's name, count and history, opens the log's text, and takes up the steps the log has not answered (`takeUp`): they wait again and are sent again as they are. Steps up to `answered`, the writer's count in the log's save, are in the text or were refused, and don't wait. A step the log refused while the writer could not hear it stays in the history; its undo is then refused, and the person can pass over it.
- **An update while somebody edits:** `keep(storage, project, host)` before the page goes, `take` in the new page, `open` with what was kept, `takeUp(steps, answered)`. A seat does it by itself: `seat.keep(storage, id)`, and `new Seat({ …, kept })` in the new page. The history and the unsent steps go on, and a step the server refused meanwhile is told.
- **A file that does not open** leaves the project that was open, its journal and its unsent steps as they were; the answer has `stays: true`. The module lets go of the old project when it begins to open, so the host plays the journal again, or keeps the old module when the file went to a new one.
- **Calls the module made itself** (an interface module, when the person edits) go to `host.made(call, answer)` or `host.madeList(bytes)`: kept in the journal and counted like the host's own. A module that is handed over with a `handle` was started by its holder, and is not started again.
- **The seat tells** "offline" once when it stops hearing the server and "online" once when it hears it again, for every time the connection is lost.
- **Builds.** A page whose module has `core` in it is another build than `core.wasm`. The server takes its steps when it was told of that build: `--with MODULE` of `run.js`, `builds` of `Rooms`.
- **A lent writer.** `Session.call_with(writer, call)` takes a call for a writer that lives outside the session, with the answers of `call`; "open" and "close" stay with `call`.
- **Memory.** A module takes 11 to 16 times a file's size while it opens it, the more clips in a megabyte the more. The host grows memory by 16 times the file before an open, and by 16 MB more whenever the module had to grow it itself. A 15.6 MB file opened in 7.3 s without and in 0.7 to 0.9 s with, on a busy laptop with the older trial module. Memory never shrinks in a module, so a much smaller file after a large one gets a new module.
- **A page's main thread** may refuse to start a large module at once. Give the host a `start` that answers a promise: the host is `busy` until the module is there, also after a trap (`answer.ready`).
- **The crash file** has the build's hash, the module's record, the journal and the call that trapped. It holds the person's project and stays on their computer. `node web/host/crash-test.mjs crash.json > core/crash_tests.blood` makes a test of it and `blood test core/crash_tests.blood --engine vm` plays it, where a trap is shown with its place in the source. Don't commit that test.

### What is checked where

- In the VM: `core/session_tests.blood`, 8 tests of the calls and answers.
- With Node on a stand-in for the module (`tests/fake-core.mjs`, the same calls in JavaScript): the host's 17 tests, and 10,000 forced traps in sessions of two writers and a log. After each session a host that never trapped applies the steps the log took, and has the text of the log and of both writers.
- With the old trial module: memory grown ahead, the trap record, and that the made-up files of the tests open and save byte for byte in the real reader.
- On the real module, by `run.sh` in the **Blood host** workflow: all of the above again, the 16 MB file, 40 rounds of open and close, and a crash file played in the VM.

## The server of the steps: `server/`

JavaScript that runs in the server next to the module, with nothing but the runtime's own `node:` parts. It is mounted by the server that already runs; nothing in it listens by itself. `server.js` is the way in.

| File | What it has |
| --- | --- |
| `disk.js` | The five things done with files (read, write, write at a place, rename, remove), in one object, so that a check can put a failing disk in its place |
| `store.js` | One project's folder: `Store.open`, `append`, `save`; `makeProject`, `adoptProject` |
| `room.js` | `Room`: one open project (the module as the log, the folder, who listens). `Rooms`: the open projects by name |
| `link.js` | `directLink`: a link for code in the server itself. The writer's side that a page loads too is in `web/host/`: `frames.js` (the events as bytes), `link.js` (`httpLink`), `seat.js` (`Seat`, which stays connected and sends steps on); `server/` has their names still |
| `http.js` | `handler(rooms)` for a server that has its own way of taking requests, and `serve` for a tool or a check |
| `removed.js` | `Removed`: what was thrown away, until it is put back or its 30 days are over |
| `media-http.js` | `mediaHandler(agents)`: the files of a project's bin for the pages, whole or in parts, and the files a page sends |
| `links.js`, `live.js`, `link-words.js`, `public.js` | Files from links: `Links` runs the program that fetches, `live.js` takes the last minutes of a stream, `link-words.js` has heard what nobody wrote captions for and keeps which seconds it knows, `public.js` keeps every address inside this network out |
| `bundle.js`, `projects-http.js` | A project as one file, and what takes space. `projectsHandler(agents)`: the same for the pages |
| `sounds.js`, `sounds-http.js` | `Sounds`: sounds and songs by name, in the person's folders and on the sites, fetched once into `<root>/.library` with their loudness set and who made them beside. `soundsHandler(agents)`: hearing one first |
| `places.js`, `places-worker.js` | Where recordings of one moment belong beside each other: `web/sound/align.js` in a thread of its own |
| `measure.js`, `measure-worker.js` | The way of a point, the shake and scene changes of a file, for an agent without an open page. The arithmetic is `web/measure/jobs.js`, that of the page; FFmpeg reads the pictures and makes them small. What was measured is kept in `<project>/measured/`, and serves every part of it until the file is another one |
| `outside.js` `exported` | A message that answers `"save":"Film.xml"` with a text has it written into `<project>/exports/` for an agent, who hears where it is; `also` names messages whose texts belong beside it. A page saves the text itself |
| `alone.js` | One server for a folder of projects, also when two start in the same moment: a name of the system that goes with its process. Who has it takes over the locks a computer that was shut down left behind |
| `chat.js` | The chat of a stream that is over, counted: messages and different people for every 5 s, and texts several people wrote. Kept in `<project>/chat/`. Who wrote is not kept |
| `templates.js` | The files a person's own template plays: kept in `.library/templates/files/` by their SHA-256, once for all templates, and brought into a project when the template is placed there. A file the project has already is taken as it is |
| `fonts.js` | `OwnFonts`: families of Google Fonts that texts name, fetched once into `<root>/.library/fonts` with their licence. https only, 64 MB a family at most, and each file is read as a font (`font-file.js`) before it is kept. A variable font is one file for all weights, and only its weight is left for the browser to set (`onlyWeight` in `font-file.js`): a canvas would make large letters narrower else. Of other families normal and bold come, and the weights that the texts use |
| `packs.js` | `Packs`: the skills, text styles, templates, fonts and sounds in `<root>/packs/`, that others made (`text/README.md`, "Packs"). A look at them counts for two seconds (20 packs of 100 files take about 90 ms), a file is read again only when it is another one; no link is followed and nothing is run |
| `colors.js` | One picture of a file, very small, with its colors, for a message that answers `"needs":["colors"]` with `media`, `time` and `size` |
| `hear.js`, `hear-worker.js`, `mix.js` | Listening for an agent: how loud a recording is as it goes on (kept in `<project>/loud/`), which short sounds of a timeline nobody hears, the clicks of a text that types itself. `mix.js` puts the sounds of `reel` together from FFmpeg with the modules of the page, for a few seconds at a time and not for an export |
| `separate.js`, `separate-worker.js`, `voice-apart.js` | The voice of a recording apart from what plays under it: `voice-apart.js` does it by the times of the words, in a thread of its own, or a program of the person's own does (`sound/README.md`, "The voice apart") |
| `speak.js`, `speak-http.js` | `Speaker`: a text read aloud by a service the person has a key of, or by a program of their own, with the times of its words. The key is in `<root>/.keys/speech.key`, and pages see its last four characters. `hear`: the words of a recording by a service, with a key of their own in `words.key` or the file that `BLOOD_GROQ_KEY_FILE` names. `speakHandler(agents)`: who speaks and who hears, and the keys, for the pages (`sound/README.md`, "A voice from text") |
| `setup-http.js` | `setupHandler(agents)`: the browser whose logins yt-dlp uses, picked and tried in "Setup" of the first page (`web/setup.js`) and kept in `<root>/.keys/cookies-from.txt` |
| `look.js` | `lookAt`: up to 12 pictures or moments of videos on one sheet, which an agent gets as a picture. Each file is opened by a program of its own |
| `needs.js`, `needs-worker.js` | What a 3D operation asks for before it can be done (`"needs"` in its answer): how people act, where a hand is, how a camera shook. `agents.js` works it out and sends the operation once more, so an agent never sees it; `three` has to be where `web/space` finds it, and `reel.wasm` beside |
| `hdr.js`, `hdr-worker.js` | A photo with real light (`.hdr`) as the picture a 3D scene reads |
| `heic.js` | A photo as a phone writes it, as a JPEG |
| `playable.js` | A video or a sound the browser can't play, as one it can: one at a time, with how far it is, a stop, and the colours of a bright recording for an ordinary screen |
| `only-media.js` | What FFmpeg and ffprobe may take a file for. `ONLY_MEDIA` stands before every `-i` and every path for ffprobe: a file called "film.mp4" can be a list that names other files of the computer. `tests/only-media.test.mjs` looks at every line that starts one |
| `buildings.js`, `buildings-worker.js`, `blocks/`, `thread.js` | A building saved in Minecraft as a 3D model; `thread.js` runs what takes long beside the server |
| `made-models.js`, `made-models-worker.js` | Models made from a few words or a picture, with what is in `blocks/`: a skin that is drawn (`skin.js`) or read and the character it is for (`person.js`), six places to stand in (`sets.js`), a face of stickers (`stickers.js`) that is drawn (`drawn-face.js`) or comes from a folder (`face-pack.js`) |
| `same.js` | Media that several projects have is stored once |
| `carry.js` | Clips copied in another project are pasted here: their files come into this one (`same.js`), or are named where they lie in a folder of the person, each under the id it gets, and the text of the clips names those |
| `people.js` | What people did since a package learnt from it last: the steps of writers that are no agents, in memory only, the latest 500 or 1 MB of a project. `habits.gather` gets them after its first line, one in a line with what each replaced: before a draft of an agent begins, before `habits.list` and `habits.start`, before a project closes and before the server ends. What `habits.start` answers stands above the first `read` of each conversation |
| `picture.js` | The small picture of a project for the list, `<project>/picture-<step>.webp`: which step it shows is in its name, so it is no part of the project and nothing has to be drawn to know that it is old. `web/project-picture.js` draws it when the page rests |
| `older-desk.js` | The person's text styles, templates and packs of the editor before this one |
| `older.js`, `older-http.js` | Where the editor before this one keeps its projects, which are not here yet or are newer there, and bringing one in. `olderHandler(agents)`: the same for the first page |
| `elsewhere.js`, `elsewhere-http.js` | Files that a project plays from another disk, and copying them into it |
| `takeover.js` | Projects of the editor before this one: what comes along, and the copy (`app/takeover.js`, and its `.bopcut` files in `bundle.js`) |
| `versions.js`, `versions-http.js` | `Versions`: the earlier versions in a project's folder. `versionsHandler(agents)`: the same for the pages. When one is kept: `agents.js`; which stay: `review` |
| `model-file.js` | `modelOf(path)`: the parts, animations and height of a .glb, without a 3D library |
| `given-http.js` | `givenHandler(agents)`: what a message of a page's own seat needs from outside |
| `folders-http.js` | `foldersHandler(agents)`: the folders the person opens, and what lies in them |

### Face stickers of one's own

A folder with PNGs, see-through around the drawing, and a `pack.json`:

```json
{"stickers":[
  {"file":"eye.png","slot":"eye","look":"open","size":[0.8,0.6]},
  {"file":"wink.png","slot":"eye","look":"closed","size":[0.8,0.6],"pupil":false},
  {"file":"grin.png","slot":"mouth","look":"grin","size":[0.9,0.4]}]}
```

| Field | What it is |
| --- | --- |
| `slot` | `eye`, `pupil`, `brow`, `mouth` or `extra` |
| `look` | one word, by which `model.face` finds it; `open` eyes, a `neutral` brow and a `smile` are worn at rest |
| `size` | of the whole picture, wide and high. All lengths are in distances between the two eyes |
| `side` | `R` or `L`, the character's own; without it for both, mirrored on the left |
| `shift` | from its place, away from the nose and up |
| `pupil` | under an eye: `false` for none, or `[away from the nose, up, size]` |
| `style` | keeps the faces of several characters in one pack; `model.stickers` takes one with `"style"` |

Beside `"stickers"`: `"places"`, where a slot goes on a head without a face, as `{"mouth":[0,-0.6]}`, and `"only":true`, which leaves out what the drawn face would add for the looks a pack does not have.

### The files of a project, for a page

| Call | Answer |
| --- | --- |
| `GET /media/PROJECT` | `{"ok":true,"files":[{"id","name","kind","duration","width","height","fps","audio","words","light","missing"}]}`: what is not known is left out; `audio` counts the audio tracks (0: silent), `words` the known words, `missing` says the file is not where it was. No paths |
| `GET /media/PROJECT/ID` | the bytes: 200, or 206 with `Range: bytes=0-65535`, `bytes=65536-` or `bytes=-1024`; `ETag`, `Accept-Ranges`, `Content-Range`, `Content-Length` |
| `HEAD /media/PROJECT/ID` | the same without the bytes: the length and the `ETag` |
| `PUT /media/PROJECT?name=take%201.mp4` | the body is the file. It is written into the project's own folder as it comes and goes into the bin: `{"ok":true,"media","name","kind","duration","width","height"}`. `duration`, `width` and `height` beside `name` are used only where the server can't read the file itself. With `found=ID` it takes the place of the missing file ID, as `found` does: a file that differs is not kept and answered with 422, `was` and `may`, and is taken with `over=1` |
| `POST /media/PROJECT` | a message of `media`: `{"do":"add","path":PATH,"copy":true}`, `found`, `rename`, `remove`, `take`, `list`, `words`, `said` (`media/README.md`). `{"do":"font","family":"Market Pen"}` fetches a font that a text of the project names (`fonts.js`). `{"do":"still","media":ID,"second":6.5}` takes the picture a video shows at that second of the file into the bin and answers as `add`: for a freeze frame. `{"do":"link","url"}` says what a link is, `{"do":"fetch","url","start","end"}` brings it in (`"light":true`: small at once, the full one after it; the file has `light` until then), `{"do":"search","query","person":true}` looks for videos by words: 202 with `{"ok":true,"fetching":{"part","left","bytes"}}` while it comes, and the page sends the same again |
| `GET /versions/PROJECT` | the earlier versions, the newest first: `{"ok":true,"versions":[{"id","at","kind","label","seconds","clips","draft":{"at","changes"}}]}`. `kind`: `draft` (before an agent's edits), `export`, `saved`, `restore` (before another came back) |
| `GET /versions/PROJECT/ID` | the text of one, for `review.restore` and `review.compare`: a page sends it after the first line of the message at its own seat, so that undo takes it back |
| `POST /versions/PROJECT` | `{"kind":"saved","label":"Before the music"}` keeps the project as the server has it now (wait for `seat.settled()` first): `{"ok":true,"version","made"}`. `made` is false when the newest one is the same. Also `export`, after an export, and `restore`, before the page brings one back |
| `POST /given/PROJECT` | `{"do":"text.caption","clip":"take"}`: what the message needs from outside, filled in as for an agent: `{"ok":true,"fields","after"}`. The page sends `fields` with the message at its own seat, and `after`, when it is there, as what follows the first line. The step is the person's then, for their undo. 422 with the reason when something is missing, as the words of a file. `{"do":NAME,"got":{"library","kept"}}` stores what the answer gave back to be kept |
| `GET /sounds/preview?kind=effect&source=openverse&ref=…` | the bytes of a sound that `sound.find` found, before it is in the project. The address stands in its `"preview"`. A site hears of the server only |
| `GET /folders` | `{"ok":true,"folders":[{"path","name"}]}` |
| `GET /folders?in=PATH` | what lies in an opened folder or below it: `{"ok":true,"path","entries":[{"name","path","kind","bytes"}],"more"}`, folders first. `kind` is `folder`, `video`, `audio`, `image` or `model` (.glb); other files are left out |
| `POST /folders` | `{"choose":true}` shows this computer's own window to choose a folder, since a browser never tells a page a path; the answer comes when the person chose, with `opened` (`null`: they closed the window). `{"open":PATH}`, `{"close":PATH}` |

| `GET /projects` | what takes space, the largest first: `{"ok":true,"projects":[{"id","bytes","media","versions","films","loose"}],"fetching","left","removed","app"}`. `removed` are projects that were thrown away and can come back. `films` is what was exported into the project's folder, `left` what was deleted and could not be removed then, `app` the editor's own folder where the host names it. `media` are the copies in the project's folder, `loose` those of them the bin does not have any more, `fetching` what lies there of links |
| `GET /projects?removed=1` | what was thrown away and can come back, the last one first: `{"ok":true,"days","removed":[{"key","what","name","at","until","bytes","project"}]}`. `bytes` of all together are what comes free: a file that several of them share counts once. `POST /projects` with `{"back":KEY}` puts one back, with `{"back":[KEYS]}` files that went together, and with `{"end":[KEY]}` takes these away for good: `{"ok":true,"bytes"}`. Both need an `Origin` |
| `GET /projects?repeated=1` | media of 4 MB and more that projects store more than once, only counted: `{"ok":true,"files","bytes","left"}`. It reads whole files. `POST /projects` with `{"merge":true}` makes one file with several names of them; names in open projects stay (`left`). With `{"left":true}` it takes away what was left of deleted projects. Only when the person asks, never by itself: it needs an `Origin`. A file with several names is never written into, only replaced |
| `GET /projects?names=1` | the list for a page, the one changed last first: `{"ok":true,"projects":[{"id","name","changed","seconds","width","height"}]}` |
| `POST /projects/PROJECT` | `{"clear":true}` takes the loose copies away: `{"ok":true,"bytes"}`. One of the last ten minutes stays |
| `DELETE /projects/PROJECT` | throws the project away with all of its folder: `{"ok":true,"key"}`, by which it comes back. Files in opened folders stay. Who has it open hears `gone`. It needs an `Origin`, as opening a folder does. 409 when another server has it open, 503 when a file of it is in use; nothing is gone then |
| `GET /projects/PROJECT/file` | the project as one file to download, `?media=0` without its videos, pictures and sounds |
| `PUT /projects/file` | opens such a file, the body as it is: `{"ok":true,"id","name","media","missing"}`, `media` counted and `missing` by name. A project of that id is not replaced: this one becomes `id-2` |

When the bin changes, by a page or an agent, all who listen to the project get `{"e":"files"}` on the stream of the steps. A seat tells it as `{"kind":"files"}`, and once more after a lost connection. The page then asks for the list again. `{"e":"versions"}` says the same of the earlier versions. `{"e":"asks","got":…}` tells the pages that an agent needs what only a page can make; a seat tells it as `{"kind":"asks","got"}`.

A reader of parts sends the `ETag` of its first answer as `If-Match` with each part: when the file changed in between it gets 412 and no bytes, and begins again. `If-Range` gives the whole file then (200), and `If-None-Match` answers 304 when nothing changed. A part past the end is 416, with the length in `Content-Range: bytes */N`. Several parts in one request get the whole file. Refusals are `{"ok":false,"kind","why"}`, with `kind` `gone` (no such file in the bin), `missing`, `closed` (outside the opened folders), `changed`, `call`, `full` (the disk), `trouble`, `again` (a window to choose a folder is open) or `none` (this computer has no such window).

The path is the bin's, never the caller's, and it is followed to where it really is and compared with the opened folders at every request. Only this server's own pages on this computer are answered. Opening a folder also needs the `Origin` a browser puts on a request: it lets everything in that folder be brought in, so no agent's call leads there.

### A project as one file

A `.bopcut` file of this server is a tar archive, so any archive program reads it: `project/project.json`, `project/kept/`, `project/words/`, `project/media/`, and `bopcut-project.json` last, which lists all of them with their lengths and sums. Paths of the computer it was made on are not in it, nor the earlier versions: who gets it sees the project as it is now. A file that was missing, or was left out, has its name in the bin and is found again with `media.found`.

Opening one trusts nothing. Only the places above count, each once and listed, with the length and the sum the list says; names become names of this computer (`media.name`), only videos, pictures, sounds, 3D models and files of colors are taken, and the text has to open in the module. Until then it lies in `.opened-…` beside the projects, and a rename makes a project of it. What the editor before this one saves as `.bopcut` is another format (`bopcut-project`: its folder of the project) and opens too: its text, its files and their words come over as `app/takeover.js` takes them, its earlier versions too, its undo does not.

### A project's folder

```
project.json   the project's file: its whole text, put in place in one go by a rename
steps.log      what the log took since that text was written, added at the end
project.before.json, steps.before.log
               the pair before this one, for when project.json can't be read
versions/      the earlier versions: list.json, and a text for each
owner.json     says that this folder is written by this server, and where the project came from
```

`steps.log` is records. A record is one line of JSON, and when the line has `len`, that many bytes and a line break after it:

```
{"k":"start","v":1,"line":"4f0c…","last":12,"answered":[["tab-1",9]],"text":"<sha-256 of project.json>"}
{"k":"step","len":345,"sum":"<16 hex digits of the sha-256 of the bytes>"}
…345 bytes: a step as its writer proposed it…
{"k":"pass","writer":"tab-1","seq":4}
```

- The first record names the text the log goes on from, by its hash, and where the log stood then: the number of its last step and each writer's count. `line` names this line of steps; it changes only when the text was replaced from outside.
- A `step` record holds what was proposed, taken or refused alike: a refusal moves the writer's count too. Played again in their order the records give the same log, because the module gives the same answers to the same calls. A `pass` record is a step that made the module fail and was left out.
- **A step:** the module takes it in memory, its record is added to the log and waited for (`fdatasync`), then the answer and the step go out. Steps that come fast are written together.
- **A save:** `project.json.new` and `steps.log.new` (a start record for the new text) are written and waited for, then the first is renamed into place, then the second. From the first rename on the new text counts. The old pair stays as `project.before.json` and `steps.before.log`: played, it gives the new text again. A text that was put together from it (`replace`) lies there as such a pair at once, since a bad disk does it again.
- **A window that was away while the text was stored** still gets the steps it missed: the room keeps the last 512 (4 MB) beside the module, which lets go of them, and begins with those of `steps.before.log` (`Store.earlier`). Without them a page that loads again could not undo what the server had taken just before.
- **After a stop at any place** the folder has a text and a log that names it: the old pair, or the new text with `steps.log.new`, which `open` puts in place. A record at the end that is not whole was never answered and is cut off.
- **What a server that was ended hard had half done** goes when the next one opens the project (`unfinished.js`): drafts of small files and files that were being sent, by the process number in their names, and a file that had its name in `media/` and was in no list yet, by an empty `.coming-PID-HOST-NAME.part` beside it (`HOST` stands for the computer: what another one is bringing into a shared folder stays) that goes as soon as the list names it. One that the person took out and can have back stays, and so does one that came while a list was written that is lost (`cameBack`). Nothing else is deleted for that nobody knows it.
- **A text that is no JSON**, as half a file after a power cut, is kept beside it as `project.damaged-….json`. The project is made again from the pair before it and the steps since, so nothing is missing. Where the log of now does not go on from that pair, as after an older version of the editor saved, the newer of the pair and the latest version that opens counts, and the page says of when it is. Either way under a new `line`. The same when the file is gone, or `owner.json` can't be read. The pages are told (`recovered`). A file of a newer format, or one with a wrong value in it, is refused with its reason and never replaced.
- **A text no log names** was written by another program. It is taken as it is under a new `line`, the old log is kept beside it as `steps.aside-….log`, and the writers are told and load the text.
- The text is stored `saveAfter` milliseconds after the last step (1.5 s), at the latest after `saveEvery` steps (512), when a project closes, and when `flush` or `POST …/save` asks.

### A room

- `propose(step)` answers when the step is on the disk: `accepted`, `refused`, `known`, `gap`, `bad`, or `held` while the disk can't take it.
- `join({ writer, after, line, send })` sends the steps after `after`, then `ready` with how far this writer's own steps were answered and its last refusals, then what happens as it happens. A writer that can't follow from where it is gets `load`.
- `load()` gives the text as of the last step that went out. Nobody is given a text, or a step, that the disk does not have: so a writer is never ahead of a server that starts again.
- **While a write fails** (a full disk, a file another program holds, a folder that is gone) the steps stay in memory and with their writers, every listener gets `trouble` with the reason in words, and the write is tried again after 0.25 s, then 0.5, 1, 2, 5 and every 10 s. `fine` follows when it worked. A server that stops meanwhile has lost nothing: the writers send again.
- **When the module can't go on** with a project the room closes, and the next call opens it from the disk, which has everything answered.
- **Timers** exist only while something is owed: after a step until the text is stored, while a write fails, and while nobody listens until the project closes (`closeAfter`, 30 s). An open project that nobody changes has none (`room.waiting`), and nothing asks again and again.

### A seat

`Seat` is a writer's host with a link. It applies a call at once, sends the steps on in their order, and applies the log's steps as they come. After a lost connection, a new server or a closed room it listens again from the last step it has (`after`). What the server answered meanwhile and did not send as a step was refused, with the reason the room kept; the rest is sent again, and a step sent twice is taken once. When it can't follow (`load`, or its own module lost the log's word) it loads the text with `host.reload` and keeps its history and its waiting steps.

Code in the server that changes a project (an agent's operations) takes a seat with `directLink(rooms, id)` and mode `strict`. That is one more copy of the project in memory for each such writer.

### Over HTTP

| | |
| --- | --- |
| `GET {prefix}/{project}` | A line of JSON (`v`, `build`, `line`, `last`, `answered`), a line break, the text |
| `GET {prefix}/{project}/steps?writer=&after=&line=` | The events, as they happen. Each is a line of JSON, and with `bytes` that many bytes and a line break. The answer stays open; nothing is sent while nothing happens |
| `POST {prefix}/{project}/steps` | A step as its JSON. The answer is the room's |
| `POST {prefix}/{project}/save` | Stores the text now |

- `?build=` names the caller's build of the module. Another one than the server's answers 409 and does nothing.
- A request with an `Origin` that is not the server's own, or `Sec-Fetch-Site` other than `same-origin` or `none`, is refused: another site can't make a browser send steps. So is one that calls the server by another name than this computer's (`notLocal`), as a site does whose name points here. Every new address asks both.
- What came in a project file is not the person's own word: nothing is fetched from its links before a press, its brief is marked `sent` (`brief.js`), and an agent that reads the project hears so.
- A failure is a line of JSON with `ok: false`, a `kind` and a `why`: `call` 400, `gone` 404, `notOurs`, `build` 409, `damage` 422, `trouble`, `again` 503.

### Older projects, and the editor before this one

- A file of format 31 or 32 opens as it is. An older, newer or damaged one gives its reason (`damage`), as in `project`.
- The server opens only a folder that has its `owner.json`. Pointed at a folder of the editor before this one it answers `notOurs` and writes nothing.
- `adoptProject(file, folder)` copies such a project into a folder of this server: the original is read once and never written, and `owner.json` keeps the hash it had. `originalChanged` says whether it changed since.

### What is checked

`server/tests`, on the stand-in and on the real module:

- An agent (strict) and two tabs (forced) work at once for 400 turns: about 370 steps, undos and redos, of which about 250 are taken and about 120 of the agent's are refused, with the text stored in between (3 to 38 times, as the timing falls). The texts of all three and of the server are the same, a module that only applies the given-out steps from the first text has that text (the log played from the start), and the file on disk has it.
- The same over real sockets, with every connection cut four times (about 160 steps taken).
- A lost connection: steps wait and arrive once; an answer that was lost; a refusal that was not heard.
- The server stopped at each of the 20 writes and renames of a piece of work (seven steps, the text stored three times), before it, half-way through it and after it, 60 stops: a new server has every answered step, the file is a whole project, and the tab goes on.
- A full disk during a step and during a save; a file another program holds; a stop while the disk is full.
- A new server while tabs are open; a file changed from outside; a step that makes the module fail in the server.
- Two tabs cut one clip at different times before they hear of each other (real module only): the second cut is refused with the reason, no clip lies on another, and the second tab then cuts the rest.
- A folder of the editor before this one; a damaged and a too new file.
- Every file of a project that can't be read: half of it, zeros, nothing, gone.
- An open project that nobody changes: no timer, no file call; it closes when the last one leaves.

`check/storm/run.mjs [MINUTES] [SEED]` is the whole editor at once, as a person starts it: random hands by mouse and keys on random and old projects, a second tab and an AI, and at random the page loaded again, closed or ended, the browser ended, the server ended at any byte of a write, a disk of its own that is full or read-only (it is mounted, so as root on Linux; else a full one is played), the clock set. Also the power cut (ext4's own shutdown, so what was not waited for is really gone), the server stopped for a while or its answers lost, a tab made twice, the module trapped, a page loaded again and again or left and come back to (Chrome keeps it alive, as at a person's), a file of the project spoilt or away for a while, the whole folder moved or copied, an earlier version brought back, and any of them while a clip is held. One round of four is on a phone, by touch. `FALLS=power,twin` lets only those fall; `again FILE` with `PROBE=1` tells after each step what undo would do. After each fall page, tabs, server, disk and a copy that follows the log have the same project, no step older than a second is lost (two seconds when the server was away too and the page ended, eight when the browser was killed then: it writes its storage to the disk late), every undo and redo led to the very text that was there (`judge.mjs`), and no file is missing or left over. It prints its seed, makes a failure again with fewer and fewer steps, and writes that to `check/storm/out/`. Five minutes are about ten rounds, or 1,300 things by hand.

- Two texts of one project may differ in a switch that says what it is anyway (`"hidden":false`) or an empty list: a clip that was hidden when the text was stored and is shown again has it written down from there on. `bare_text` leaves that out, and so do the checks that compare.

### What went wrong on the way

- The room's disk work was known as running one turn longer than it ran. A step that came right after an answer joined work that was over, and waited for a timer. Now the work says it is over at its own end (`#loop`'s `finally`), and starts in a turn of its own.
- The timer that tries a failed write again keeps the server's process going: something is owed. The timers for a save and for closing a project nobody listens to do not.
- Reading a file no longer refuses a scene that has one id twice (it is put right when the file is opened). An edit that brings such a scene is still refused: `ids_once` in `wire_read.blood`.

### The interface on this host (`editor/work.blood`, `web/bridge.js`, `web/calls.js`, `web/projects.js`)

The interface module holds the project itself, so that it reads thousands of clips a frame without a call. Every change of it is a call:

- **One way to change.** `Editor.work` is the writer the drawing reads. A change lends it to `Editor.session` (a `core.Session`) for one call and takes it back. `editor/work.blood` has the calls the editor makes itself: a step is `begin`, `again` or `extend`, `end` or `cancel`. Nothing else in `editor` calls `apply`, `undo` or `open`.
- **The host's calls** reach the module through the exports `call_surface` and `answer_surface`, which take the window's handle. `web/host`'s `Module` gets them by its `names`. The names `core_call` and `core_answer` are taken: the module links `core` in.
- **The editor's own calls** (a click, a drag, a key) happen inside `step_surface`. Each is kept with its answer in `Editor.made`; after every step the page takes them with `made_surface` and puts them into the host's journal (`web/calls.js`), and the steps in their answers go to the seat.
- **A drag is one call in the journal.** While it is open, every move is an `again`, and the journal keeps the last one of a row. A typed name is a step that ends when the field is left or something else is done.
- **One host for each opened project,** each on a new window of the same compiled module. A file that does not open leaves the open project and its journal alone, and the note says why.
- **A trap** anywhere in the module is given to `host.recover`. The host opens a new window and plays the journal. The page then takes that window, tells it the media and the place (scene, playhead, scroll, zoom, selection, In and Out; read with `back_surface` at most every 200 ms) and says in one line that the editor was started again.
- **A new window counts on.** The page goes by numbers of `Editor.report` (saves, what it lays out). A new window gets the last numbers of the one before (`News.Counts`), so that no part of the page has to know that the window changed.
- **A host call is no message.** The toolkit draws again only after a message, so `call_surface` marks the window as changed itself. A drag that was open is still open in the journal and can go on. A journal that can't be played is told too, and the project opens as it was when opened.
- **A project of the server** opens with `?shared=ID` or `openShared(id)`: a `Seat` of `server/seat.js` over `server/link.js`, mode `forced`. Steps of others arrive through `host.receive` and show after the next frame. A lost connection is a line at the top that stays until the seat is settled; then "Connected again." once. Save writes on the server.
- **Saving a file.** The length in `metadata.duration` has no edit. `Editor.file_text()` writes it into the text for the person and leaves the project as it is. The text the server stores has the length of the file as it was opened.
- `check/run.mjs` serves `blood/` with the page at `/web/`, because the page loads `../server/seat.js`. With `CORE_WASM` set it starts the real server of the steps for the subject `shared`.

Wanted from `core`, `web/host` and `server` (used as they are, with these ways around):

1. A method of `Host` for calls the module made itself. Now `web/calls.js` writes `journal`, `pending`, `writer`, `seen`, `next` and `quiet` and calls `checkpoint()`.
2. `Module` runs `__wasm_call_ctors` also when it is given a handle. The page hands it the exports without that one.
3. `seat.js`, `link.js` and `frames.js` run in a page but live in `server/`. A page that is served alone can't load them.
4. `httpLink`'s `build` compares with the build of `core.wasm`. The interface module is another build, so the page sends none.
5. `Host.open` clears the journal before it knows that the file opens. The page makes a new host for each project.
6. The seat tells nothing when it is online again; the page waits for `settled()`.
7. An edit for `metadata.duration`, or the server working it out when it stores a save.
8. `Session.call` with a borrowed writer, so that the editor need not lend its client and take it back around every call.

### One server for a folder, and limits (`lock.js`, `http.js`, `frames.js`)

- **The lock.** A server holds a project's folder by a file `lock-N` in it (its process, its computer, since when), and lets go by renaming it to `lock-N.free`. The newest number counts. A second server is refused with `elsewhere` and a line that names the process and says what to delete when that server is gone. A lock of a process that is gone on this computer, or a file that is not whole, is taken over: the new server writes `lock-(N+1)`, looks again, and holds the folder only when its own file is the newest. Three servers opening one folder at once, 25 rounds: one gets it each time. Two real processes, the first one killed: the second took the folder as `lock-2` and had every step.
- **What the lock can't know:** a process number that the computer gave to another program, and a lock from another computer, look alive. The line of the refusal says which file to delete.
- **A step that is too large** (over 64 MB) is answered with the reason, status 413, and the rest of what was sent is read and thrown away, not kept. Before, the connection was cut and the sender saw no reason.
- **A listener that does not read** is let go when 16 MB wait for it and nothing left for 15 s; it comes back like after any lost connection. In the check a listener was let go after 22 to 24 steps of 200 KB, listened again and loaded the text once.
- **Reading frames of a stream** keeps the pieces and joins them once. A 16 MB project in 64 KB pieces took 896 to 1,002 ms before and 9 to 16 ms now.
- **A file that was put right** when it opened stays on the disk as it was until somebody edits: looking at a project changes nothing in it. The text that was put right goes to the disk just before the first step does. So the text there is always the one every stored step was made on, also for a later version that puts such a file right in another way. A file that is damaged is the one exception: it is kept aside and the newest version that opens takes its place at once.
- **`close()` of the host** answers `busy` while the module starts again, and changes nothing then.

### The main track in the log

With `keep_apart`, and where gaps on Main close by themselves (`ripplesMain`), the log also refuses a step that was made without knowing what the log did meanwhile, when it leaves the main track worse than it was: starting later than before (`MainLate`), or with more empty time between its clips (`MainGap`). Without knowing: another writer's step was taken since the step's `base`, or the log refused a step it is built on. For that a step names the oldest step of its writer that waited when it was made, as `"after":SEQ`; it is left out when none waited. A writer that nobody came between may leave a gap, as with `"ripple":false`. Where gaps stay open neither is refused: the rest stays when the first clip goes, and the export asks about the empty start. A locked main track is passed over: nothing ripples on it, so nobody could keep the rule there. A clip that stays where it is (locked, a caption, part of a transition) may have a gap before it. Ripple edits of three writers in any order of arrival, 60 rounds: Main starts at 0 and has no gap and no overlap on every side. A writer that deletes on Main sends the delete and the moves that close the gap as one step.

## Contracts and feature packages: `contracts/`, `feature/`, `example/`

- `contracts/features.md` is how a feature package adds its messages, and `contracts/frame.md` what a player may count on in a frame. `node contracts/check.mjs` runs the samples of both pages against the built modules.
- A message `"example.nudge"` goes to the package `example`, which reads the project and answers a `feature.Reply`: values, one step of edits, a refusal in one line, or unknown. `core` runs the step through the writer, so it is sent, kept in the journal and undone like `run`.
- An answer that changed nothing says `"same":true`. The host keeps no such call.
- `core/features.blood` and the `deps` of `core/package.blood` are written by `node check/features.mjs` from the members of the workspace that have a `messages.blood`. The run fails when they are stale.
- `example` is in the module that ships, so that every check of a host can send a message to the real module. It is three messages and can do nothing a `run` can't.

## What an agent edits with: `agent/`

- `agent/README.md` lists the operations: read, check, place, split, trim, cut, delete, move, text, volume, transform, and the writer's own undo and redo. Each is a message `agent.NAME` and one step made by a function of `timeline` with `How.by` as `.Agent`.
- Times are seconds, a clip is named by its id, and an answer holds only the ids the step made. A refusal is one line with what to send instead; a refusal of `timeline` is put into such a line in `refused` of `agent/messages.blood`.
- What a person set on an agent's clip is refused with the name of the setting, and goes through with `"over":true`.
- With `agent`, the module of `core` holds `timeline` and `picture` too.
- `server/tests/agent.test.mjs` makes a short from a recording through the server, compares the project with `short.expected.json`, and undoes it to the bytes of the start.

## How an agent gets in: `server/agents.js`

- An AI program has four calls: read, do, check, guide. `server/agents.js` is all of them; `server/agent-http.js` puts them on HTTP, and `server/mcp.js` speaks the Model Context Protocol by hand (JSON-RPC, four requests), over HTTP and over a process's input and output. `server/run.js` starts the server, or that process. `agent/README.md` says how to connect.
- An agent has a seat at the project, as a page has: a module of its own, steps in the log's order. `do` answers an operation when the log has answered its step.
- When the log refuses an agent's step, another writer was first. The operation is made again on what that writer left, up to three times in all. So two agents that make a clip in the same moment get two ids.
- A list with `"one":true` is one step. `begin` opens a step, each message between `begin` and `end` is more of it (`did` in `core/session.blood`), and `end` sends it.
- A field of a message is read with `feature.text`, `feature.number` or `feature.flag`. They fail with `feature.Wrong` on a value of another kind, so a package can't read it as absent; a flag or a number in quotes counts.
- The guides are `guides.txt` in a package, a topic for each operation with a line that runs. Each package holds its lines by a test of its own; the server's check runs those of `agent`.
- The first guide names the agents' everyday topics and each package in one line (the first line of its `guides.txt`). `guide more` names the rarer topics, `guide PACKAGE` what a package has, `guide package.message` one message; a message without a topic is told by its row in the package's README. What is rarely wanted has a second line, `also: ` and a few words, and shares one line with its like. 1118 characters with 12 packages, and never 1200.
- What a message needs from outside the project (the time, a file's facts, the bin, the person's library) its package names in `wants.txt`; the server fills it into the call before the module sees it, so a replay needs neither files nor clock. `kept` and `library` come back through the answer and are stored beside the project; a caller can't send them.
- `media` is the bin: files of the opened folders only, names every system takes, one id for one file. Facts of a file come from ffprobe; without it the caller says them.
- An agent sees its film with `view` and `"at"`: 1 to 12 seconds on one picture, drawn by the page that makes its exports (`shots` in `server/films.js`, `web/unattended.js`), from the project as it is then. Nothing of it is kept.
- `read` ends with what a person changed on the agent's clips (`changed_by_person` in `agent/messages.blood`) and with where the person is: the page tells the playhead and the selected clips (`web/pointed.js`, `POST /agent/at`; the browser nobody sees says nothing), and the server forgets it after half an hour.
- A recipe is a promise: `check/subjects/shortest.mjs` sends the one for a game over the protocol, counts the calls and the bytes that were read, and looks at the picture. `server/tests/short-guide.test.mjs` runs the lines of the others.
- Only this computer calls: the caller's address and the name it called the server by are checked, and a request a browser sends for another site is refused. That is the guard of the steps, and the name on top of it.

## Rules

- Never drop a field. What the types don't know goes to `Layout` as raw JSON.
- A new field needs three things: its name in `*_FIELDS`, a line in the read and write function, and a place in `samples/everything_tests.blood`.
- A bad file gives `Damage`, never a trap.
- A new edit returns its exact reverse, and joins the generator in `writers_tests.blood`.
- Nothing in an edit may depend on a place in a list. Ids decide; places are wishes.
- All writers must end with the same bytes. A step is applied from its JSON, also by its maker.
- Nothing a host sends may trap, and a call may not depend on anything but the calls before it: no clock, no random number. The journal plays the calls again.
- An export for checks only goes into `corecheck`, never into `core`: every `@export` of a package is in its module. `tests/exports.mjs` checks that the module that ships has none.
- What leaves the server is on the disk first: a step's record is in `steps.log` before its writer gets an answer and before another writer gets the step.
- One folder of projects has one server at a time. Two that write one folder lose steps.
- The server never writes into a folder without its `owner.json`.
- Samples are made up. No real projects or media.

## Language traps

- The VM can't read files of the computer, so samples are Blood source in `samples/`.
- In the VM, `std.json.push_str` and `Bytes.push_i64` copy the whole buffer on each call. `writer.blood` has its own.
- `"#ffffff"` ends an `r#"…"#` text. Use `r##"…"##`.
- A closure type can't name its failures. Write `fails E` on the function that takes it.
- A closure that owns what it is given needs `move` on the name: `{ t, move change => … }`.
- `@inline` is refused on a function whose closure is called in more than one place.
- In a function that returns `Option`, `x?` leaves early. A test isn't one: write `x is .Some(v)`.
- `.Some(x) != y` needs the full name, `Option.Some(x)`.
- The VM never frees memory. Run random tests a few seeds at a time.
- A random test that fails first looks for a smaller case. In the VM that can run out of time or memory and hide the failure: `--shrink-probes 0` shows it.
- In a function's signature, `from { … }` comes before `fails`.
- A `view` into the state that reaches what a function returns is refused (`view_escapes`), also through a call that copies it, and `.clone()` on the result does not help. Make the copy first: `let name = "${c.name}"`.
- `priv fn Type.method` is seen in its own file only. For a helper used by several files of a package, write a free `priv fn name(mut x: Type, …)`.
- `.None` and `.Some(x)` as the two ends of an `if` need the type on the `let`.
- A generic function that calls `std.mem.replace` needs `<T: std.Storable>`.
- A function can't return a part of a `DocNode` it was given. Check with one call, then take the part where it is used.
- A failing test with a seed is made smaller for minutes and looks like a hang. Pass `--shrink-probes 0`.
- A compiler cache belongs to one workspace. With the `BLOOD_DB` of another workspace, `blood check` answers "ok" for that other one.
- A `for` walks no text. For its bytes: `let raw: [u8] = text`, then `for b in raw`.
- `[0u8; 64]` is an array, not a `Vec`. A function that takes `mut out: [u8]` takes either.
- Every `@export` of a package is in the module, whichever entry is built: `blood build core.wasm.root` and a second root in the same package gave the same bytes. What only checks may call goes into a package of its own that uses the first (`corecheck`).
