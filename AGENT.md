# bopcut — shared human + AI workspace

**bopcut** is a fork of [OpenCut](https://github.com/opencut-app/opencut-classic) by the OpenCut team (MIT license; see `LICENSE`). All credit for the base editor belongs to them; this fork adds an agent bridge and a few small improvements. It can be used for any video project. Humans edit in the UI as usual; agents (AI/scripts) can read and modify the same timeline without overwriting human edits.

## Running
**A copy made by the Windows installer** (`git config bopcut.prebuilt` says `true`) needs none of the commands below, and no `bun install`: that would add about 2 GB. Start it with the person's bopcut shortcut or `script\bopcut.cmd`: that returns at once and leaves an icon near the clock, with the log in `.git\bopencut-local\bopcut.log` (`--console` runs it in the window instead). The commands in this guide work there as written, from the bopcut folder; Bun fetches the few packages they use the first time (up to about 90 MB). If `bun`, `ffmpeg` or `yt-dlp` is not found, put `script\tools.cmd` in front: `script\tools.cmd bun run agent status`.

**A copy for development:**
```
bun install
cd apps/web && bunx next dev --turbopack -H 127.0.0.1 -p 3000
```
No account or database is required. Projects and media are stored under `BOPENCUT_DATA` (default `<repo>/workspace`), in `projects/<projectId>/`: `project.json`, `media/<mediaId>.<ext>`, and media metadata. Git ignores `workspace/`. Old browser projects and their media are automatically copied the first time they are opened; the browser copies are not deleted. Deleting a disk project does not trigger another copy.

## Guide index

The details live in topic files under `docs/agent/`. Read only the ones the task needs.

| File | What it covers | Sections |
| --- | --- | --- |
| [`docs/agent/cli.md`](docs/agent/cli.md) | Every `bun run agent` command, its flags and its output. | [Agent CLI](docs/agent/cli.md#agent-cli) |
| [`docs/agent/mcp.md`](docs/agent/mcp.md) | The MCP endpoint, its tools and how chat apps connect. | [MCP server](docs/agent/mcp.md#mcp-server) |
| [`docs/agent/workspace.md`](docs/agent/workspace.md) | `.env.local`, the workspace folders and the bundle, draft and notes files. | [Agent workspace (`apps/web/.env.local`)](docs/agent/workspace.md#agent-workspace-appswebenvlocal), [Moving projects between data folders](docs/agent/workspace.md#moving-projects-between-data-folders) |
| [`docs/agent/drafts.md`](docs/agent/drafts.md) | How drafts apply safely, replacing a clip or its media, keyframes and rules (loop, sway, wiggle, spring, follow another clip), effects and masks on a clip, attached clips, and the change log agents read back. | [Draft reliability](docs/agent/drafts.md#draft-reliability), [Changes for agents](docs/agent/drafts.md#changes-for-agents) |
| [`docs/agent/notes.md`](docs/agent/notes.md) | What the person points at, timeline notes, frames, evidence shots and tab sync. | [What the user points at ("fix this")](docs/agent/notes.md#what-the-user-points-at-fix-this), [Notes and frames](docs/agent/notes.md#notes-and-frames), [Evidence shots (a screenshot with highlights)](docs/agent/notes.md#evidence-shots-a-screenshot-with-highlights), [Live sync between tabs (experimental)](docs/agent/notes.md#live-sync-between-tabs-experimental) |
| [`docs/agent/media.md`](docs/agent/media.md) | Footage candidates, sections from links, images, sound effects, music, moments in long footage, videos the browser cannot decode and scrub proxies. | [Footage candidates](docs/agent/media.md#footage-candidates), [Media from links (sections, not whole videos)](docs/agent/media.md#media-from-links-sections-not-whole-videos), [Images from Wikimedia Commons](docs/agent/media.md#images-from-wikimedia-commons), [Sound effects](docs/agent/media.md#sound-effects), [Music](docs/agent/media.md#music), [Finding moments in long footage](docs/agent/media.md#finding-moments-in-long-footage), [Videos the browser cannot decode](docs/agent/media.md#videos-the-browser-cannot-decode), [Local scrub proxies](docs/agent/media.md#local-scrub-proxies) |
| [`docs/agent/audio.md`](docs/agent/audio.md) | Fades, ducking, voice isolation, noise reduction, take words, a new voice for a finished edit, voice-over cuts, cuts that never chop a word, and lining up recordings by their sound. | [Audio fades](docs/agent/audio.md#audio-fades), [Line up by sound](docs/agent/audio.md#line-up-by-sound), [Ducking (music under voices)](docs/agent/audio.md#ducking-music-under-voices), [Voice isolation](docs/agent/audio.md#voice-isolation), [Noise reduction](docs/agent/audio.md#noise-reduction), [Words for recorded takes](docs/agent/audio.md#words-for-recorded-takes), [A new voice for a finished edit](docs/agent/audio.md#a-new-voice-for-a-finished-edit), [Voice-over cuts stay extendable](docs/agent/audio.md#voice-over-cuts-stay-extendable), [Cuts that never chop a word](docs/agent/audio.md#cuts-that-never-chop-a-word) |
| [`docs/agent/visuals.md`](docs/agent/visuals.md) | Designed names and titles in one op, subject cutout, cutting out a VTuber or anime character, upscaling, removing a logo or timestamp, camera shake, motion blur, split layout, face following, transitions, freeze frames, cover pictures, splitting into shots, roll, slip and slide, text that fits a width, quote cards, pictures in a box and Lottie animations. | [Designed text in one op](docs/agent/visuals.md#designed-text-in-one-op), [Subject cutout](docs/agent/visuals.md#subject-cutout), [Character cutout](docs/agent/visuals.md#character-cutout), [Upscaling](docs/agent/visuals.md#upscaling), [Removing a logo or timestamp](docs/agent/visuals.md#removing-a-logo-or-timestamp), [Camera shake](docs/agent/visuals.md#camera-shake), [Split layout (game on top, facecam below)](docs/agent/visuals.md#split-layout-game-on-top-facecam-below), [Following a face](docs/agent/visuals.md#following-a-face), [Transitions](docs/agent/visuals.md#transitions), [Animation presets](docs/agent/visuals.md#animation-presets), [Freeze frames](docs/agent/visuals.md#freeze-frames), [Splitting into shots](docs/agent/visuals.md#splitting-into-shots), [Fine trims: roll, slip and slide](docs/agent/visuals.md#fine-trims-roll-slip-and-slide), [Text that fits](docs/agent/visuals.md#text-that-fits), [Quote cards (native, editable)](docs/agent/visuals.md#quote-cards-native-editable), [A picture in a box](docs/agent/visuals.md#a-picture-in-a-box), [Lottie animations](docs/agent/visuals.md#lottie-animations) |
| [`docs/agent/captions.md`](docs/agent/captions.md) | Native styled captions. | [Native styled captions](docs/agent/captions.md#native-styled-captions) |
| [`docs/agent/models.md`](docs/agent/models.md) | 3D models (GLB/glTF, VRM, FBX, OBJ, COLLADA, STL, PLY), their parts and their animation, 3D text, 3D scenes with one camera, lights and a ground, models made from a picture, skeletons for models without bones, editing a model in Blender, and sending a scene from Blender. | [3D models](docs/agent/models.md#3d-models), [3D scenes](docs/agent/models.md#3d-scenes), [3D models from a picture](docs/agent/models.md#3d-models-from-a-picture), [A skeleton for a 3D model](docs/agent/models.md#a-skeleton-for-a-3d-model), [Editing a model in Blender](docs/agent/models.md#editing-a-model-in-blender), [Sending a scene from Blender](docs/agent/models.md#sending-a-scene-from-blender) |
| [`docs/agent/compounds.md`](docs/agent/compounds.md) | Compound clips in the editor and for agents, multicam clips (several cameras of one moment, cut while the sound plays on), and templates: designs to fill in. | [Compound clips](docs/agent/compounds.md#compound-clips), [Multicam clips](docs/agent/compounds.md#multicam-clips), [Templates](docs/agent/compounds.md#templates), [Compound clips for agents](docs/agent/compounds.md#compound-clips-for-agents) |
| [`docs/agent/exports.md`](docs/agent/exports.md) | Exports, reviews and render results for agents. | [Exports for agents](docs/agent/exports.md#exports-for-agents) |
| [`docs/agent/ops.md`](docs/agent/ops.md) | Every draft op in a few lines with an example that runs, and the steps of the usual jobs: what the MCP tool `guide` answers. | [Jobs](docs/agent/ops.md#jobs), [Draft ops](docs/agent/ops.md#draft-ops) |

## Work modes

A project can say what it is for: `mode` is `editing`, `creating` or `generating`, or absent (older projects, or the person has not said). Read it from `list_projects` (`mode`), the snapshot (`projectMode`, null when absent) or the bundle you write (`mode`). It can change later, so read it again before a long piece of work. Each mode sets what comes first:

- **editing**: existing footage made watchable for its purpose (clips for short video from a long recording, a podcast tidied from a long session). **Speed of output comes first**: many usable results, fast. Start from the footage and its words (`transcript-view`, `silence-plan`), cut to the point, add captions. Review for what breaks a clip (chopped words, a missing payoff, unreadable captions), not for polish, and hand back after one tidy pass.
- **creating**: content that starts from a script, with most visuals (animation, 3D, motion graphics) built by the agent as a draft that the person edits and the agent then tidies. **Story and output are balanced**: follow the script's beats, keep the draft complete enough to edit, and spend a second pass on what the person changed. The script is wherever the person keeps it (a file in the agent workspace or a project note); ask once if you cannot find it.
- **generating**: video made by generation models from a script and a chosen style. **The story comes first**, because generating is cheap: spend the passes on the script, its hook and its turns before generating, and regenerate a shot rather than polish it. The editor has no generating tools yet.

Without a mode, ask what the project is for when it changes what you would do; otherwise follow the person's request.

## Preferences

Before assembling a bundle or draft, read the general `PREFERENCES.md` in `AGENT_PREFS` and the project/channel `AGENT_WORKSPACE/PREFERENCES.md`, if present. Both files are private and are not stored in the repository. The editor does not read them.

Human edits are logged in `AGENT_WORKSPACE/edits/<projectId>.jsonl`. `get_brief` returns up to five `ruleCandidates`, read from the end of the workspace's 20 most recently changed logs (all projects): kinds of edit the person made to agent-made clips in three separate actions or more, the most repeated first. Each has `edits` (separate actions), `projects` (where those edits are), `medianDelta` (null unless the values are numbers) and `typical` (the most frequent change with its `times`; null when no change repeats or it is too long to list). They are hints, not rules. For the whole log, run `bun apps/web/scripts/edits-summary.ts <AGENT_WORKSPACE> [other workspace...]` (add `--json` for JSON, including `ruleCandidate`). Write a new rule only when a pattern appears in three separate edits; changes made by one action count once. Each rule includes the rule, evidence with counts and projects, and date; the human may edit or delete it. See `PREFERENCES.example.md` for an example.

## Packs (shared skills, presets, fonts and sounds)

A pack is a plain folder that people share: editing skills for agents, text style presets, templates, fonts and sounds. Put it in `AGENT_WORKSPACE/packs/<id>/` and it is used at once, with no restart. `<id>` is the folder name: letters, digits, `.`, `_` and `-`, at most 64.

```
packs/short-form/
  pack.json             {"name": "Short-form basics", "description"?, "version"?, "author"?, "license"?, "homepage"?, "retired"?: ["old-hook"]}
  skills/hook/SKILL.md  front matter: name, description, kind (technique or style)
  presets/bold.json     a text style preset, as in the workspace's presets/ (see Native styled captions)
  templates/            designs to fill in, <name>.bopcut-template.json, as in the workspace's templates/
  fonts/                font files (TTF, OTF, WOFF, WOFF2), in this folder itself
  sfx/                  sound effects (MP3, WAV, M4A, Ogg, FLAC, AAC, Opus), in subfolders if you like
  music/                songs
  README.md, LICENSE    optional
```

- **Skills:** `bun run agent packs` lists every pack with its skills (`{name, description, kind, file}`), its presets, its templates and how many sounds it has. Read the `SKILL.md` of the skills that fit the task before planning. A `technique` skill is a reusable way of editing (a hook, B-roll, punch-ins); a `style` skill is one creator's or channel's look, so follow it only when the person asks for that look. Skills named in `retired` are listed under `retiredSkills`: do not use them. A skill without a `description` is described by its first paragraph.
- **Presets** are listed in the editor and used in drafts as `<id>: <name>`, for example `short-form: Bold`. A pack's preset is never written: saving that name in the editor makes the workspace's own copy in `presets/`, which is then listed in its place. A preset whose listed name would pass 80 characters is skipped.
- **Templates** in `templates/` (the file a template is downloaded as, at most 8 MB) are listed in the editor with the pack's name, and by `list_templates` as `<id>:<file name>`, for example `short-form:opener`: that is the id the op `template` takes. They can be used, not changed; **Save as template…** on a clip of one makes the person's own. One whose file cannot be read is under `ignored`, with the reason.
- **Fonts** in `fonts/` are listed in the editor's font picker after the workspace's own fonts (`AGENT_WORKSPACE/fonts`), by the family each file names, so a pack's presets can use them. `GET /api/agent/fonts` names them `pack~<id>~<file>`, and that name is how the editor loads them. A font in a folder inside `fonts/`, or elsewhere in the pack, is listed under `ignored`. The listing counts each pack's `fonts`.
- **Sounds** in `sfx/` and `music/` join the sound and music libraries, after `AGENT_FILES_ROOT` and the folders in `BOPENCUT_SFX_DIRS` or `BOPENCUT_MUSIC_DIRS`.
- **Nothing in a pack is run.** bopcut reads only Markdown, JSON, text and media files, and follows no links (a linked pack folder is not read). The listing names, for each pack, the `ignored` files (code, other files, links), and overall the `problems`: folders without a valid `pack.json`, which are not packs.
- **Writing a skill:** write each rule for a mistake that really happened in an edit, not a step-by-step procedure, and retire it once it is no longer needed.

## Other changes from upstream
- Dropped GIFs are converted to silent video with the configured FFmpeg command. Transparent GIFs use VP9 WebM and opaque GIFs use H.264 MP4.
- Fix: preview interruption on effect tracks (`effect_pass_groups`).
- Removed: React Scan, Next dev indicator, databuddy analytics.
