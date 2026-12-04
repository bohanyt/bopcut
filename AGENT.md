# bopcut — shared human + AI workspace

**bopcut** is a fork of [OpenCut](https://github.com/opencut-app/opencut-classic) by the OpenCut team (MIT license; see `LICENSE`). All credit for the base editor belongs to them; this fork adds an agent bridge and a few small improvements. It can be used for any video project. Humans edit in the UI as usual; agents (AI/scripts) can read and modify the same timeline without overwriting human edits.

## Running
```
bun install
cd apps/web && bunx next dev --turbopack -H 127.0.0.1 -p 3000
```
No account or database is required. Projects and media are stored under `BOPENCUT_DATA` (default `<repo>/workspace`), in `projects/<projectId>/`: `project.json`, `media/<mediaId>.<ext>`, and media metadata. Git ignores `workspace/`. Old browser projects and their media are automatically copied the first time they are opened; the browser copies are not deleted. Deleting a disk project does not trigger another copy.

## Agent CLI

With the editor server running, use these commands from the repository root:

```sh
bun run agent status
bun run agent selection
bun run agent notes
bun run agent export --name "Final" --format mp4
bun run agent export --name "Review" --preview
bun run agent frames --times 0,1,2 --width 960
bun run agent transcript-view --project-id ID --timeline
bun run agent narration-plan --project-id ID --clip CLIP_ID --new-media MEDIA_ID --json
bun run agent silence-plan --project-id ID --ignore-media "Music bed"
bun run agent clean-takes --project-id ID
bun run agent read-timeline --project-id ID --element-ids ID,ID
bun run agent apply-ops --project-id ID --file ops.json
bun run agent read-changes --project-id ID --after SEQ
bun run agent view --project-id ID --from 12 --to 32 --rows 8
bun run agent view --file media/take.mp4 --from 8 --to 16
bun run agent review --project-id ID --file exports/out.mp4
bun run agent voice --name hook --text "Who wins this round?"
bun run agent assemble --script script.txt --plan plan.json --submit --project-id ID
```

`status` returns the most recent timeline snapshot and its readiness at the time it synced. `selection` reports the last editor selection. `notes` lists the notes in the snapshot. A chosen project (`--project-id`) answers from its own snapshot, or from the last synced one when that is the same project. Reads stay inside the agent workspace: a link that leads out of it is refused. Read the preference files directly (see *Preferences*).

The agent routes trust every request that reaches the server, so keep the server on `127.0.0.1` (as in *Running* above) and never expose its port to a network. `bun run dev`, `bun run start`, the local launcher and `docker-compose.yml` all listen on `127.0.0.1` only; a plain `next dev` without `-H 127.0.0.1` listens on every network interface. The server also answers only to requests addressed to `localhost`, `127.0.0.1` or `[::1]` (any other name in the `Host` header gets 403), and its API refuses calls made by another site's page. `BOPENCUT_ALLOWED_HOSTS` (comma-separated names) adds names, only for a server you deliberately reach by another name. Its pages also refuse to be shown inside another site's frame; `BOPENCUT_FRAME_ANCESTORS` (origins such as `https://studio.lan:8443`) allows ones you embed it in on purpose.

Status and notes default to the last project that synced. Use `--project-id ID` to choose a project or filter the selection. Use `--url` or `BOPENCUT_URL` to change the server origin from `http://127.0.0.1:3000`. The command writes JSON to stdout and errors to stderr. Use `--timeout SECONDS` to change the 30-second request limit.

For `export` and `frames`, `--timeout SECONDS` sets how long the CLI and server wait without a change in the reported stage (600 seconds by default, at least 10). Jobs can run as long as they keep reporting progress. They print progress to stderr and the result JSON to stdout. Use `--project-id ID` to choose the project. For export, use `--quality low|medium|high|very_high` and `--fps N` to override the defaults below. For frames, pass comma-separated seconds to `--times`, or use one or more `--element ID` flags to capture the start of a root timeline element by its ID or agent ID. Both commands accept `--allow-missing`.

Run `bun run agent transcript <url> [--lang CODE] [--range START-END] [--timeout S]` from the repository root. It works with the editor and server closed. Each run fetches captions from the source using the section retrieval settings for yt-dlp, cookies and proxy. The default timeout is 30 seconds. It writes progress to stderr and JSON to stdout.

```text
{source:{id,pageUrl,title?,duration?},language,origin:"creator"|"auto",
 coverage:[{start,end}],cues:[{text,start,end,words?:[{text,start,end}]}],warnings}
```

Times are seconds in the original video. A range returns overlapping cues with their full source times. The command picks the original language when known, or the first available track, and prefers creator captions for the selected language. Automatic captions use JSON3 when offered and VTT otherwise. Repeated lines and sound-effect cues are kept. Word times are included when the caption track supplies them. Automatic captions can be off by a few seconds, so verify openings with frames or audio before cutting. If captions are unavailable, try a different language or use manual ranges. Speech-to-text requires a configured command in a later release.

**Read saved words with `transcript-view`.** Start the local server and pass the project ID. The editor can stay closed. The default `--timeline` reads the saved root timeline, including audible clips inside compounds. Use `--media NAME` for the entire source, where NAME is an exact media name or ID. The command writes plain text to stdout. Clip entries show their timeline and source edges. Repeated media use an `@` reference, and sources with identical names show their IDs. Each phrase row shows timeline seconds, source seconds, the gap since the preceding known words, and its clip number. Pauses of at least 0.5 seconds split phrases. Long runs split at word boundaries after at most 25 words or about 12 seconds. The timeline follows trims, speed, and mute settings. A gap means no known words in that interval. Stored words are required, and sources without words are marked. Output stays under 20 KB and identifies where omitted entries begin if it reaches the cap. Older supported projects are migrated in memory.

**Plan dead-air and filler cuts with `silence-plan`.** Start the local server and pass the project ID. The editor can stay closed. It reads the saved root timeline and the words stored with its media, mapped as in `transcript-view`. It proposes a cut for every pause of at least `--min-gap` seconds (default 0.4) and keeps `--pad` seconds (default 0.08) next to each word. A pause that holds a filler sound (eh, ehm, um, uh, hmm, erm, ahm and their longer spellings) is cut at any length, and a filler closer to a word than the pad is cut up to that word's edge, so none of it stays; `--keep-fillers` turns that off. The silence before the first word is cut unless you pass `--keep-lead`, and the silence after the last word only with `--tail`, because endings often hold music or an end card. A clip that plays sound without stored words blocks cuts over its time, so untranscribed speech is never cut. Such clips are listed under `unchecked` and the blocked pauses under `skipped`. Pass `--ignore-media NAME,...` (media names or IDs) for sound that may be cut through, such as a music bed. Cuts land on whole frames. The JSON has `cuts` (each with `kind` lead, gap, filler or tail, its `seconds`, and the words `after` and `before` it), `removed`, and `ops`: `cut` ops ordered from the last to the first, so they can go into one draft as they are and apply as one Undo step. Check a few cuts with `view` first, and add `basedOn` to the draft.

**One clean line per script line with `clean-takes`.** For narration read in takes (lines said again when they went wrong, restarts inside a sentence). Start the local server and pass the project ID. The editor can stay closed. It needs:
- the project's script (`scripts/<projectId>.md` or `.txt`, or `set_script`);
- words on the takes: the voice-over recorder gets them by itself, and imported recordings get them with **Get words** in the media bin.

How it works:
- **Which audio:** it reads the audio clips on the saved root timeline as they are cut now. A part the person removed never comes back. `--media NAME,...` limits it to some recordings.
- **Readings:** for each coded line it finds the line's readings in those words. The match tolerates fillers, small slips and suffixes such as -nya. When a line is begun again, the later start is taken.
- **The pick:** the last complete reading (85 % of the line's words or more), else the most complete one (`partial`).
- **Repeats:** a word group said twice in a row inside it ("doesn't have, doesn't have an Xbox") is cut to its last reading, unless the script says it twice too.
- **Sound check:** ffmpeg checks the picked spans for sound that no word covers, which is often a cut-off restart the recogniser dropped.
- **Loudness:** in the same pass it measures each line as it will be heard (all its pieces, ITU-R BS.1770 integrated loudness and true peak, a mono recording on both stereo channels as the editor plays it) and gives its pieces a `volume` that brings it to -16 LUFS (`--loudness LUFS`, `--loudness off` keeps the takes' levels). Speech peaks some 20 dB over its loudness, so the editor's master limiter (in the preview and the export) catches the peaks; a line whose loudest peak would need more than 4 dB of it stays under the target and is listed in `check` (a pop or a knock), as is a line that needs more than +12 dB (its background noise comes up too). `lineDetails[].loudness` has `integrated`, `truePeak` and `gain`.
- **Verify (`--verify`):** speech-to-text hears the clean lines again as they will play: their pieces back to back, 1 s apart, in one request (more only for very long scripts), with no script prompt to lean on. It needs `GROQ_API_KEY` or `BOPENCUT_GROQ_KEY_FILE` on the server. What was heard is compared with what the plan keeps of each line (its `said`; the script was compared when the take was picked), so a word the narrator added on purpose is no mistake. Each line gets `heard`: `said`, and when there are any, `repeats`, `extra` (heard on top: a leftover or a comment), `fillers`, `missing`, `unclear` and `differ`. A kept word not heard sends that line once more with 0.3 s of audio around each piece: heard there, the cut clips it (`missing`); not heard there either, the recogniser leaves it out anyway (`unclear`, most often a short unstressed word). `differ` is a kept word heard as another word, most often only how the recogniser spells it. `check` lists all of them but `unclear` and `differ`. Give a long script more time with `--timeout`.
- **What it returns:**
  - `lineDetails` per line: `status` clean, partial or missing; `takes`; `said`; `missing`; `repeats`; `unworded`; and `spans` with media and source seconds.
  - `check`: the lines to listen to and why.
  - `ops`: draft ops that lay the lines back to back on a new `Narration` track (`--track`, `--gap` seconds between lines, default 0.3), each piece pointing at its recording by `mediaId`, with captions of the words said (`--no-captions` leaves them out).
- **Notes to listen through:** the ops end with timeline notes (text starting `Clean takes · `): one over each line in `check`, on its pieces, with the reasons, and one at each splice. Clicking one in the notes list moves the playhead there. A frame that already has a note gets none. `--no-notes` leaves them out; `notes` in the result counts them.
- **Fades:** where the pieces of a spliced line meet they fade 20 ms each side, and a line's outer edges fade 10 ms, so a splice never clicks.
- **Running it again:** a new plan's ops first delete the clean pieces and captions of the last one (their `clean-…` agent ids) and its notes (`delete-note`, only those the person has not answered), so the lines are replaced, not doubled.
- **Where it goes:** the plan is also written to `clean-takes/<projectId>.json`. Send the ops with `submit_draft`: one Undo step, and the takes are not changed.

**Preview a narration replacement with `narration-plan`.** Start the local server. The editor can stay closed. Pass one unretimed, uploaded audio clip's ID in the saved root scene and a different audio asset's media ID. Both recordings need saved transcripts of at most 5,000 words, with positive, non-overlapping intervals. The old clip may be trimmed between words. The plan places the entire replacement at the old start. It reads the saved project and two media records without writing files. Use `--timeout SECONDS` to limit the request.

The short output shows counts and the first eight matched spans. `--json` gives both sets of words, their project timeline seconds, the shift at the span's start, and confidence and reason. Use `--from SECONDS` or `--to SECONDS` to limit details and counts to a half-open root timeline range. Rows are included if either the old or proposed position intersects the range. Unchanged elements are counted by default. Add `--all` to include their rows. Word and pause references use one-based indices in the full alignment, with recognized two-word numbers counting as one entry. The planner normalizes case, outer punctuation, and English and Indonesian numbers zero to twenty. It compares bounded windows between ordered phrase anchors. Isolated words, repeated phrases without enough context, and small spelling differences require review. Affected clips crossing those matches have no proposed frames. `limited` means some windows exceeded the matching budget.

Element rows show clip addresses, anchors, whole-frame positions at the reported FPS, and recorded human edits. Anchors inferred from timing are candidates. Adjacent main-track clips share one cut position. If the other edge has no anchor, it stays at its old frame. If the cut cannot move on both sides, both clips are flagged for a decision. The plan indicates which side takes a longer pause or whether it is split by the original fraction. Short audio and effects within 150 ms of a unique word start keep their signed lead and original whole-frame length. Compound rows describe the wrapper. The plan flags projected cuts into protected content or extensions past available source. It does not fit speed changes, holds, transitions, or collisions. Notes report possible moves when their linked elements move together. Totals include omitted details. JSON shows at most 1,250 element rows and 256 entries per other section, with per-section byte caps that keep output under 1.6 MiB. Root timelines are limited to 10,000 clips.

**Make a range picture with `view`.** The command saves a PNG under `AGENT_WORKSPACE/views/` and prints the relative path, byte count, time range, and row count as JSON. Each row shows a midpoint frame, audio peaks, and known words. Project views also show visible timeline text and clip edges. Word ticks mark the start times and use two lines for labels. A dot marks a label that cannot fit. An orange tick marks a word clipped by an edit or the requested range. Specify seconds with `--from` and `--to`, and choose 1–12 rows (default 8). Ranges must be 0.1–120 seconds long and fit inside the saved timeline or source file. PNGs are 960 pixels wide and capped at 8 MiB. Project views use the saved project and hidden browser described under *Export*, with no open editor needed. Project views share the render slot and progress timeout with other CLI render jobs. For a local video, `--file` takes a path under `AGENT_FILES_ROOT` and uses FFmpeg and FFprobe. Set `BOPENCUT_FFPROBE` if FFprobe is neither beside the configured FFmpeg nor on PATH. This mode works with the server closed. An optional `<file>.words.json` sidecar has the source word format below. Interrupt either view with Ctrl+C.

**Review an export with `review`.** Run it with the local server on and the export file under `AGENT_FILES_ROOT`. It reads the saved timeline and decodes the export. It cannot run during another review, export, or microphone capture. The default timeout is the larger of 180 seconds and 120 seconds plus 0.3 times the video duration in seconds. Use `--timeout SECONDS` or cancel with Ctrl+C. Install FFmpeg and FFprobe for file checks. When unavailable, the report lists skipped checks and still inspects the timeline.

Review estimates scratch space at 2,304 bytes per decoded 64×36 gray frame, up to 128 bytes per frame for timestamps, and four bytes per native-rate audio sample per channel. A ten-minute 30 fps export with 48 kHz stereo needs about 262 MiB of temporary storage. Keep 2 GiB free in addition to the estimate. Review refuses to decode if the scratch volume has less available.

The command writes `AGENT_WORKSPACE/review.json`, optionally with up to 12 evidence PNGs under `reviews/`. Use `--pictures none` for JSON only. The JSON includes `version`, `projectId`, `file`, `stale`, `sceneId`, `expected`, `observed`, `findings`, `cuts`, `pictures`, `omittedPictureRows`, `skipped`, and `timing`. Export profiles record the scene, sound setting, and range when available. Reviews without a known export scene say that they use the current saved scene. Cut evidence uses decoded video timestamps, including variable-rate files. Review evidence is published with the report. A stale-file notice means timeline comparisons may be inaccurate. The command prints grouped counts and sample times to stdout. Act on confirmed errors and warnings. Keep informational findings as context, and limit fixes and re-exports to three review passes. Review leaves the project untouched.

**Check a draft before handing it over.** Run `bun run agent draft-check --project-id ID [--from SECONDS] [--to SECONDS] [--json] [--all] [--pictures]` after saving. The command works with the editor and server closed. It reads the saved scene, resolves compounds, and writes its report to stdout. List what you fixed and what you left on purpose when you hand over the draft.

Source rows count visible video and image uses, including silent footage. Generated transition parts are excluded from every source metric. Overlapping uses of one source count once toward its seconds and share of the checked range. Their gap is zero. A run means touching shots from one source on the same lane. Repeats appear first. Single-use sources are counted, and `--all` or `--json` lists them as space allows.

Motion rows use consecutive rendered frame times to measure steps, short displacements, changes in speed, and peaks on Bézier curves. The report excludes motion from generated transitions. Pass `--position` (default 0.04) or `--scale` (0.06) in canvas shares per frame, `--rotation` (10) in degrees per frame, or `--opacity` (0.15) in opacity units per frame. Scale uses the fitted source size when known and a full-canvas reference otherwise. Findings use root timeline seconds and compound paths. The check reads timeline properties without inspecting pixels, occlusion, effects, or the appearance of cuts. It reports limits on rows or sampled motion.

With `--pictures`, FFmpeg samples the active source frame at three times per shot. Look-alike groups require two informative matches for every pair. Flat or very dark frames do not vote, and the comparison also checks local detail. Sharp crops can exceed the default threshold, and text below the sample resolution can look identical. `--picture-limit` caps the first shots checked in timeline order (default 120, maximum 300). Adjust normalized RGB distance with `--picture-distance` (0.038), freeze length with `--freeze-seconds` (0.35), or the outlier distance with `--outlier-distance` (0.2).

Dense inspection covers source spans up to six seconds or three short windows in longer spans. Freeze findings require three moving frame steps on each side, without a cut-like jump. Terminal holds and motion below the detector's noise floor can go unreported. The check cannot tell whether an internal hold was intentional. Events outside the windows, frames beyond the decode cap, and unusually long frame intervals beyond the preroll can go unobserved. Up to 12 evidence PNGs go in a temporary directory. The picture pass checks saved source pixels, including baked footage. It does not draw the draft's overlays, masks, effects, or transitions. The report gives coverage, missing media, and omitted rows.

**Make narration with `voice`.** Set `BOPENCUT_TTS` to a text-to-speech command, for example in `apps/web/.env.local`. The command is optional; bopcut ships none. It is called as `<BOPENCUT_TTS> --text-file IN.txt --out OUT.wav --words OUT.json`. It must write a WAV file to `--out` and may write the spoken words as a JSON array of `{text, start, end}` in seconds to `--words`. The setting is one executable path (spaces allowed) or a command line with quoted parts, as for `BOPENCUT_FFMPEG`. Run `bun run agent voice --name NAME --text TEXT` or `--text-file PATH` (a UTF-8 file under `AGENT_FILES_ROOT`, at most 100,000 characters). The server can be closed. The result is saved as `AGENT_FILES_ROOT/voice/NAME.wav` with `NAME.wav.words.json` beside it when words were reported, the sidecar format that `view --file` reads. An existing name is kept unless you pass `--replace`; a replacement without words removes the old word file. A failed, cancelled, or timed-out run (default 600 s, `--timeout SECONDS`) leaves the previous take unchanged. The JSON output has `path`, `duration`, `wordsFile`, optional `warnings`, and `asset`, which can go into a draft `add` element as is. Its `words` enable `cut:"words"`, `startAtWord`, and captions from the same timings. Speak one line or section per file, so each can be redone or moved alone.

**Keep the project's script in `scripts/<projectId>.txt` or `scripts/<projectId>.md`** in the agent workspace, in the same format `assemble` reads (`A01. Text`; a plain text works too, one line per line). Over MCP, without the workspace on disk, write it with `set_script` and read it back with `get_script`. The editor's Script panel (Show the script, next to the microphone) shows it as a teleprompter while the person records. It reads the file again when the person comes back to the editor window, and at once after `set_script` when live sync is on, so an edit you make shows up without a reload. The person can paste or edit the script in the panel, which writes the same file. Change the file instead of handing over a separate teleprompter page. A take recorded while the panel is open is named by the coded lines on screen when it started and stopped, such as `Voice 3 · A03–A05` (`Voice 3 · A03` for one line): read the media names (`transcript-view --media`) to know which lines a take holds.

**Build the first draft from a script with `assemble`.** It runs without the editor, and with `--submit` it needs the server, not an open tab (see the hidden editor below).
- **Script:** a UTF-8 file under `AGENT_FILES_ROOT` with one coded line per line, such as `A01. Text of the line`. Other lines, such as headings and comments, are skipped, and a code may appear only once.
- **Voices:** each line's take is `voice/<CODE>.wav` (or `.m4a`, `.mp3`, `.ogg`, `.flac`; `--voices FOLDER` changes the folder), with the `<file>.words.json` that `voice` writes. A WAV's length comes from its header. Other formats take the end of their last word plus 0.2 s.
- **Plan:** an optional JSON object keyed by code: `{"A01": {"visual": {"kind": "news", "asset": {"path": "shots/a01.png", "type": "image"}, "trimStart"?, "params"?, "note"?}, "voice"?: {"path": "voice/take.m4a", "start": 12.3, "end": 15.8}}}`. Use `voice` for a span of a long take, such as a clean-take map.
- **Draft:** one draft (`atomic`, one Undo step).
  - The lines play back to back on the `VO` audio track, from `--start` (default 0) with `--gap` seconds between them (default 0). Each clip is named by its code (`vo-<CODE>`) and keeps its words.
  - Each line gets a caption on `Captions`, built from the words actually spoken, with their timings (else the script text), and with `--caption-preset NAME` if given.
  - Each line's visual goes on the main track and lasts until the next line starts, so a gap never shows black.
  - A line without a visual gets a placeholder caption `[A03 · footage] note` on `Placeholders`, for you to replace with a `replace` op later.
  - A line without a voice take is left out and listed under `missing`.
- **Output:** the draft is written to `AGENT_WORKSPACE/assemble/<name>.draft.json` (`--name`, default the script's name). The answer is `{file, lines, voiced, placeholders, missing, duration, ops}`. `--submit --project-id ID` also sends the draft through the editor's `submit_draft` and adds its answer as `submitted`.

**Checklist before recording.** `bun apps/web/scripts/checklist.ts (--project-id ID | --script PATH) [--plan plan.json] [--voices voice] [--confirm A01,A02] [--name NAME] [--json] [--url ...]` turns the coded lines of a script (with `--project-id`, `scripts/<projectId>.md` or `.txt` in the agent workspace) and its `assemble` plan into a checklist, before anything is placed on a timeline:
- **Voice:** recorded when `voice/<CODE>.*` exists (as for `assemble`), the plan's `voice` file exists, or, with `--project-id`, a take recorded in the editor covers the line (takes are named `Voice 3 · A03` or `Voice 3 · A03–A05`); otherwise `RECORD`.
- **Visual:** `have` when the plan's `asset` file is under `AGENT_FILES_ROOT` or its `mediaId` is in the project; `MISSING` when it is not, with the plan's `source` (add it to a plan visual: who or what supplies it, such as "record a 20 s gameplay capture" or "screenshot the project page"); `optional` for a visual marked `optional: true` and for `alternatives:[visual, ...]`; `no visual planned` when the plan has none.
- **Confirming:** `--confirm A01,A02` ticks those items. A confirmed item stays ticked while its line is unchanged (case and spacing do not count). When a confirmed line changes, it is unticked and flagged for review until it is confirmed again.
- It writes `checklists/<name>.md` (one item per line, for the person) and `checklists/<name>.json` (the confirmations) in the agent workspace, and prints the checklist and a summary: `voiceMissing`, `visualMissing`, `noVisual`, `optional`, `review`, `confirmed`.

Start with a transcript to find the relevant words or a pause. Use a range picture to check the cuts, titles, and sound around it. Use the file protocol below for drafts, changes, historical frames, and comparisons.

## MCP server

The editor server also answers the Model Context Protocol at `http://127.0.0.1:3000/api/mcp` (use your port). Add it to an MCP client as a Streamable HTTP server; it needs no login and answers local clients only, with the same checks as the agent CLI. The editor can stay closed. The tools reuse the CLI commands and return their results, both as text and as structured content:

- `list_projects`: project IDs, names and last change, newest first, with `mode` when the project has one (*Work modes*). A project the person archived (hidden from the home page's list, its files untouched) has `archived: true`; it can still be opened and changed.
- `get_brief`: call it first for a project. It returns what the person wants to make and its sources (the Brief, `AGENT_WORKSPACE/briefs/<projectId>.json`), the pipeline, the script, how many notes are open, both preference files, and the next step for the pipeline. When there is no goal yet, `ask` says to ask the person.
- `set_script`: replaces the project's script with `{projectId, text}`: coded lines like `A01. Text`, or plain lines. Each code may appear once; a script that repeats one is refused (takes and `assemble` go by the codes). It goes to the same file the Script panel writes and answers `{lines, coded, updatedAt}`. `get_script` returns the whole script (`get_brief` shortens a long one) and its lines with their codes.
- `add_to_brief`: adds sources you found, or questions for the person (a `note`), to the Brief: `{projectId, sources: [{kind: link | file | document | note, value, note?}]}` (a file is a media name in the project or a path), 1 to 50 at a time. They show in the editor's Brief tab marked as the AI's.
- **The Brief** is the first tab of the editor's left panel: the person writes the goal and adds links, files from the project's media (by name), pasted documents and notes. The file is `{goal, sources: [{id, kind, value, note?, by: person | agent, addedAt}], updatedAt}`. The tab saves a moment after each change (`POST /api/agent/brief?projectId=` with `{goal, sources, base}`, `base` being the `updatedAt` it last read) and reads it again when the window gets focus. A save keeps the person's goal and list, plus the sources added after `base` that the tab has not seen yet, so a source you add while the person types is not lost. Removing a source the person has seen removes it.
- **Who is connected:** the server remembers the `clientInfo` an app sends on `initialize` and, per project, its last tool call. The home page's Setup tab and the editor's indicator show it ("<app> · reading the brief", with "Last activity on this video: …, 5 seconds ago" in its tooltip). A change says it applied ("draft applied", "script saved") only once its answer confirmed it: a draft the editor answered, ops that went in, a script written. The editor fetches it when its window gets focus again; with live sync on, the event stream also pushes each call (`event: presence`). Both show how to connect an app: the steps per app and a prompt to paste into it.
- `get_status`, `get_notes`, `get_selection`: as the CLI commands of the same name.
- `read_transcript`: as `transcript-view`, with `media` for one source.
- `plan_silence_cuts`: as `silence-plan`, with `minGap`, `pad`, `keepFillers`, `keepLead`, `tail` and `ignoreMedia` (a list).
- `plan_clean_takes`: as `clean-takes`, with `gap`, `track`, `media` (a list) and `noCaptions`.
- `submit_draft`: changes a project. Pass `projectId` and the draft's `ops`, with `label`, `basedOn`, `atomic` and `onConflict` as in `draft.json` (see the file protocol below). The server writes `draft.json` with a new `rev` and the `projectId`, and the open editor applies it as one Undo step. The tool waits up to 15 s for the result. A draft in `draft.json` that had not applied yet is moved to `drafts-applied/superseded-*.json` and named in `replacedDraft`.
- `get_draft_result`: the editor's result for a `rev`: `applied`, `message`, and the whole result entry with `saved` and the result per op (from `draft-result.json`, or `draft-results/` when a later draft's result came after it). It waits up to `waitSeconds` (default 15, at most 50) while the project is open.
- `export_video`: as `export`, with `name`, `format`, `quality`, `fps` and `allowMissing`. As for the CLI, an open editor tab of the project renders it, or else a hidden browser that the server starts. When the video is done within about 20 s, the answer has its absolute `path`; otherwise it has a `jobId`.
- `get_frames`: as `frames`, with `times`, `elements` or `noteId` (and `sceneId`), `width` (default 960, smaller than the CLI's full frame) and `allowMissing`. The frames come back as JPEG pictures (the first 8) with their `paths`.
- `make_voice`: as `voice`, with `name`, `text` and `replace`. It is offered only when `BOPENCUT_TTS` is set. The result has the take's absolute `path` and the CLI's JSON, whose `asset` goes into a `submit_draft` add op as it is. A take that is not done after 600 s is stopped, and the previous file stays.
- `read_timeline`, `apply_ops`, `read_changes`: the timeline as small ops, with live sync on the server (see *Live sync between tabs*). `read_timeline` gives the stored timeline and its `seq` (filter with `sceneId`, `trackIds`, `elementIds`). `apply_ops` applies ops that carry the value they replace; they reach every open tab at once. A refused op comes back with the current value, and on a clip an agent made, a field the person changed is refused unless `force: true` (when the person agreed). `read_changes` lists the events after a `seq`. Without live sync, `apply_ops` says to use `submit_draft`.
- `get_job`: the `status` (`running`, `done`, `failed` or `cancelled`), `stage` and result of an export, frames or voice job. It waits up to `waitSeconds` (default 20, at most 50) for the job to finish. `cancel_job` stops a running job. Jobs live in the server's memory, with the last 20 finished ones kept, and a restart forgets them. As with the CLI, one render runs at a time, and a stage that has not changed for 600 s stops the job.

Drafts apply in the editor. If a tab has the project open, that tab applies the draft. A tab counts as open while it holds its wake stream (`/api/agent/wake`, which tells it about new drafts and render requests) or has read the workspace in the last few seconds. If no tab of the project is open, the draft tools open the saved project in a **hidden editor**. This is Chrome or Edge without a window, on the profile `BOPENCUT_DATA/.draft-browser`, kept apart from the render browser (set `BOPENCUT_BROWSER` to choose the executable). It applies the draft the way a tab does, as one Undo step and then a save. While it loads, the tools answer `hiddenEditor:"opened"` or `"running"`; call `get_draft_result` until `answered:true`. A small project takes about 15 s the first time. A later draft of the same project reuses the hidden editor. It closes once no draft of its project waits and the last result is saved, after 60 s of quiet, and after 15 min at most. It holds one project at a time: a draft for another project waits with `hiddenEditor:"busy"` until the current one is done. If the person opens the project in a tab meanwhile, saves stay guarded: a save from an older copy is refused as a conflict and never written over the newer one. Set `BOPENCUT_HIDDEN_EDITOR=off` to keep the old behaviour: the tools answer `editorOpen:false` and the draft waits in `draft.json` until the person opens the project. Drafts written straight to `draft.json` without the MCP tools still need an open tab. Clients ask the person before a tool that is not marked read-only (`readOnlyHint:false`): `submit_draft`, `make_voice` and `cancel_job` (also `destructiveHint:true`), and `export_video` and `get_frames`, which write new files into the workspace. Problems come back as tool errors with the CLI's messages, and so do a draft the editor did not apply and a failed job. A remote mode with a login is planned.

**Drafts with no tab open, applied by the server.** With live sync on (`BOPENCUT_LIVE_SYNC=1`), a draft the server can apply by itself skips the hidden editor: only `set`, `delete`, `cut`, `add` and `replace` of text, graphics and clips of media already in the project (`mediaId`), `group`, `ungroup`, `transition`, `animate` and the note ops. The draft engine runs on the stored timeline, and its change goes in as the agent's ops, so fields the person changed stay theirs, as with `apply_ops`. It takes well under a second. The answer has `appliedOn:"server"`, and `get_status` then has a new snapshot (`editor:"server"`, with `seq`) to base the next draft on. A `basedOn` must be the project's latest snapshot; another one is refused as stale, and a new snapshot is written to read. Ripple is off, as in a freshly opened editor. Drafts that import new files, icons, caption presets or 3D models, set `words`, or use `freeze`, `evidence`, `split-layout` or `compound` still open the hidden editor. With a tab open, the tab applies every draft as one Undo step: a change the server makes reaches an open tab like another tab's edit, which that tab cannot undo.

## Agent workspace (`apps/web/.env.local`)
```
BOPENCUT_DATA=/path/to/data-folder      # Default: <repo>/workspace
AGENT_WORKSPACE=/path/to/workspace      # Default: <repo>/workspace
AGENT_FILES_ROOT=/path/to/asset-root    # Default: AGENT_WORKSPACE
BOPENCUT_TTS="/path/to/tts-command"     # Optional, for `agent voice`
GROQ_API_KEY=...                        # Optional, word timings for recorded takes (or BOPENCUT_GROQ_KEY_FILE)
BOPENCUT_LIVE_SYNC=1                    # Experimental: tabs of one project show each other's changes live
BOPENCUT_ALLOWED_HOSTS=studio.lan       # Optional: names besides localhost the server answers to
BOPENCUT_FRAME_ANCESTORS=https://studio.lan:8443  # Optional: origins allowed to show its pages in a frame
```
`BOPENCUT_DATA` is the parent of the `projects/` directory. Open and switch projects from the home page (`/`). `BOPENCUT_DATA` is read on each request; restart the server after changing `AGENT_WORKSPACE` or `AGENT_FILES_ROOT`. Keep private data outside the repository.

| File in AGENT_WORKSPACE | Direction | Contents |
|---|---|---|
| `bundle/bundle.json` | agent → editor | complete draft; the home page's **From the agent** tab (or **/agent**) imports it as a new project. The tab lists it until that version is imported, and also shows a `draft.json` no editor has answered yet, with a link to its project |
| `bundle-imported.json` | editor → agent | `{rev, projectId, importedAt}`: the version of `bundle.json` imported last (`rev` = SHA-256 of the file, also sent as the `x-bopencut-bundle-rev` header of `GET /api/agent/bundle`) and the project it became |
| `project.json`, `sync/<projectId>.json` | editor → agent | current timeline after each edit, 0.8 s after its save lands (while edits keep a save pending, at least every 5 s), including the content of every compound clip (see *Compound clips for agents*); characters other than letters, digits and `-` are left out of the sync file name |
| `draft.json` | agent → editor | per-item operations; applied within about a second as **one Undo step** (the server watches the workspace and wakes the open tab) |
| `draft-result.json` | editor → agent | result per operation (items deleted by the human are skipped) of the latest draft. A result that arrives late (a draft whose project was closed reports once its own upload or rollback is done) never replaces the result of a draft queued after it |
| `draft-results/<rev>.json` | editor → agent | each draft's own result, also when `draft-result.json` holds a later one. Every result has `startedAt`, when the editor queued the draft |
| `draft-results/projects/` | editor → agent | the latest result of each project's drafts, by when they were queued |
| `drafts-applied/` | editor → agent | each draft once applied (it is moved here from `draft.json`, so it never applies to another project opened later). Drafts that failed or were skipped move here too: read `draft-result.json` and write a new `rev` to retry. A newer draft written at the same moment is never moved; one replaced by an even newer draft before it applied is kept here as `superseded-*.json` |

**bundle.json** (any `schema`): `name,width,height` (the project canvas, in pixels), `fps?` (project frame rate), `mode?` (`editing`, `creating` or `generating`; see *Work modes*), `assets:[{key,path(relative to AGENT_FILES_ROOT),type:image|video|audio,name}]`, `main:[el]`, `audio:[el]`, `overlay:[{name,type:"video"|"effect",elements:[el]}]` (index 0 = topmost). `el`: `agent_id,name,start,duration,trimStart` (seconds), `asset` or `effect`+`effectParams` (`blur` with `intensity` 0–100; `color-adjust` with `brightness`, `contrast`, `saturation`, `temperature` and `tint`, each −100 to 100, where 0 changes nothing and brightness 100 is one stop brighter; `sharpen` with `intensity` 0–100 and `radius` 0.5–5 pixels of a 1080-pixel short side; `grain` with `intensity` 0–100, `size` 0.5–10 and `colored` true or false, new grain 24 times a second; `glow` with `intensity` 0–100, `radius` 1–100 pixels of a 1080-pixel short side and `threshold` 0–100, where only parts brighter than the threshold glow and 0 makes the whole image glow softly), `params` (e.g. `transform.positionX/Y` = pixels from canvas center, `opacity`, `volume`), `size:[w,h]` (display size in pixels), `keyframes:[{path:"opacity"|"scale"|param,time,value}]`. A video element plays without its own sound unless it has `sourceAudio: true`; for sound you want to edit separately (volume keyframes, ducking, fades of its own), add an audio element with the same asset instead (on an audio track, also an existing one named without a `type`, a video asset becomes an audio clip of its sound, as the editor's Extract audio makes one; a video without sound fails the op). `speed` (video and audio, 0.01 to 5) plays the source faster or slower: `duration` stays what plays on the timeline, so the clip shows `duration × speed` seconds of its source from `trimStart` (without `duration`, it plays to the end of the file), and `maintainPitch: true` keeps its sound's pitch. `masks:[{type, params?}]` (video, image and graphic) adds masks in the order they apply: `rectangle`, `ellipse`, `split`, `cinematic-bars`, `heart`, `diamond`, `star`, `text` or `freeform`, each with its params over the shape's defaults. A box's `centerX` and `centerY` are its centre's offset from the clip's centre and `width` and `height` its size, all as fractions of the clip (`canvasLocked: true` makes them fractions of the canvas, so the window stays put while the clip moves); `feather`, `inverted`, `rotation`, `strokeWidth` and `strokeColor` work on every shape. A param the shape does not have, or a value outside its range, fails the op. Both work wherever an element is built (bundles, `add`, `replace`, compound content). On an existing clip, a `set` with `speed` (and `maintainPitch`) works like the editor's speed: the clip keeps its source span, so it gets shorter or longer (at 0.5 a 2 s clip becomes 4 s), keys stay on the same footage, `speed: 1` removes the speed, and a clip that would grow into the next clip on its track fails (make room first). A `duration` in the same or a later `set` is what plays on the timeline at that speed. `masks` in a `set` replaces the clip's masks, and `masks: []` removes them.

**draft.json**: `{schema:"opencut-agent-draft-1", rev, label, projectId?, ops:[{op:"set", match:{agentId}|{id}, start?, duration?, trimStart?, params?, name?}, {op:"delete", match:…}, {op:"add", track:{name, type?:"video"|"audio"|"effect", index?}, element:el}]}`. For `add`, `el.asset` is an object `{path,type,name}` (not a bundle key); an existing track with that name is reused, otherwise one is created (overlays are inserted at `index`). Exact names take precedence; `Main`, the legacy `Utama`, and the editor default `Main Track` are aliases of each other (so `Main` reaches the main track of a compound made in the editor). Existing saved track names are not renamed. The entire draft is one Undo; changed/added items are selected immediately. `match` can also reach inside compound clips, and `group`, `ungroup`, and `compound` ops exist: see *Compound clips for agents*. `replace`, `atomic`, `set` keyframes, and `mediaId`: see *Draft reliability*.

An `add` whose final span overlaps another clip on the named track fails. Pick a free span or use a separate track for simultaneous clips.

**Editing on top of the user's edits (`basedOn`).** Put the `syncedAt` of the snapshot you read into the draft as `basedOn` (a snapshot from `window.agent.snapshot()` in the console counts too).
- If the user changed a field that an op touches after that snapshot, the op is refused: `ok:false`, `stale:true`, `fields`, and `current` holding the current values. Re-read the snapshot and apply your change on top.
- For `set`, the touched fields are the given `start`/`duration`/`trimStart`, each `params` key, and the keyframes. A `caption` update rewrites text, words and style, so it counts as touching the whole element (`element`): it is refused if the user changed that caption in any way. New `params.content` on a caption also counts its words and highlights (`caption`), since new text rewrites them.
- `delete`, `replace` and `ungroup` are refused if the element changed at all (`element`), moved to another track or its track was muted, hidden or renamed (`track`), or, for a compound clip, if anything inside it changed, including its notes (`content`). They are also refused if the element appeared after the snapshot, or if a note the user pointed at it after the snapshot would be left pointing at nothing (`a note on it (added after basedOn)`, with the note's id in `current.note`). `cut` checks the clips it removes or trims the same way.
- With ripple editing on, an op that would move a clip the user moved after the snapshot is refused (`start of … (moved by ripple)`).
- Checks compare the snapshot with the timeline as it was before the draft, so two ops of one draft never trip over each other, and an element added by an earlier op can be changed by a later one. An element an earlier op moved into a compound (`group`) is still checked, and an op on a compound the draft made is checked by what it holds. `group` is refused for a clip whose track changed (`track`), and `resolve-note` for a note the user reopened or changed (`note`). An op that gives pictures to a compound on an audio track (which then moves to a video track) is refused if the user moved that compound to another track or changed its track since the snapshot (`track`).
- Fields the user did not touch apply as usual, and nothing is ever locked. Without `atomic`, the other ops still apply; with `atomic:true`, one stale op cancels the whole draft. If every op of a draft fails (for example all are stale), nothing is applied or saved, and the draft result has `applied:false` (and `stale:true` when an op was stale).
- The editor remembers its last 64 snapshots. An unknown or malformed `basedOn`, or one from a different project or root scene, refuses the whole draft as stale before anything is imported. The result has `stale:true` and `sceneId` for the current root.
- A draft whose assets finish loading while the user drags on the timeline (moving, trimming or resizing clips) waits for the release (at most a minute) instead of cancelling the drag. The draft is refused if the open root at the start or at commit differs from the root where it was queued.
- Use a snapshot taken after your previous draft applied.
- Drafts without `basedOn` are not checked.

**Keep the user's changes.** Set `"onConflict":"keep"` on a draft, or on a `set`, `animate`, or same-`agentId` `replace` op. An op can override the draft with `"onConflict":"refuse"` to use existing stale checks. With either no policy or `"refuse"`, `basedOn` behavior is unchanged, and without `basedOn` the draft can overwrite any field as usual. Explicit element IDs still work.

- A snapshot lists `humanFields` on protected elements, including within compounds. Fields are `start`, `duration`, `trimStart`, `track`, `retime`, individual `params.<key>` and `keyframes.<property>`, and `caption` for text, word timings and emphasis as one value. Caption style remains individual params. Masks, effects, and transitions use existing behavior. They do not create ownership, but a `set` of `masks` is refused as stale (`masks`) when the person changed the clip's masks after the snapshot, also under `keep`, and a `set` of `name` likewise (`name`) when the person renamed the clip; a `set` of `speed` checks `retime` the same way, and under `keep` a speed the person set stays (`kept: ["retime"]`).
- A successful keep op adds `kept` when it preserves fields. For example, `{"op":"set","match":{"agentId":"phrase-1"},"start":4,"params":{"color":"#aaccff","opacity":0.85},"onConflict":"keep","take":["params.color"]}` keeps a protected start and applies the color and unprotected opacity. A successful `take` releases the named ownership even when writing the current value. Later keep ops in the draft can edit the released field, including drafts with `basedOn`.
- Keep refuses an op when a safe merge is unclear. It resolves protected timing and track before checking caption words, placing keyframes, or validating source bounds and overlap. When the clip cannot fit, the op fails with its current timing and track. Word cuts (`cut: "words"`, `startAtWord`, or `endAfterWord`) report protected `start`, `duration`, or `trimStart` under `kept` and fail until those fields are taken or the op runs without keep.
- Keep checks the result after ripple and refuses the op if it would introduce an overlap. A keep replacement of a compound with protected descendants fails with `kept: ["content"]`. Address the children directly to rewrite them. Compound trims use the duration of the nested tracks after any earlier ops in the same draft. A keep op fails with `kept: ["track"]` if it would move a compound off its protected track, including when its children gain visuals on an audio track.
- Ownership follows the project's saved elements and Undo history. Human changes claim only their directly edited fields. A neighbor shifted by ripple and keyframes clipped as a side effect of trimming do not acquire ownership. Splits preserve the marks on agent-addressable pieces and claim edited timing. Clip duplicates and pasted copies are human-made and have no agent ownership. Duplicating the whole project preserves its elements' ownership. Compound moves preserve the ownership of the contained elements. Older projects and external writes do not infer ownership.
- The selected clip shows a mark when it has protected fields. Choose **Let the agent change this again** in the clip menu to clear them in one undoable step. Drafts and bundles themselves do not claim human ownership.

Browser console: `window.agent.snapshot()`, `window.agent.selection()`, `window.agent.applyDraft(draft)`, `window.agent.ready()` (readiness, see *Draft reliability*), `await window.agent.whenReady()` (true once ready; call it before `applyDraft` from the console).

### Moving projects between data folders

Each server keeps its projects in its data folder (`BOPENCUT_DATA`). To move projects to another server's folder, or to copy them, run:

```sh
bun apps/web/scripts/project-move.ts --from DATA_A --to DATA_B --projects ID1,ID2 [--move] [--workspace-from WS_A --workspace-to WS_B]
```

- **What comes along:** the project's whole folder (timeline, media, words, op log, summary, thumbnail) and its archived state. Scrub proxies are a cache and are made again where the project opens. With both workspaces given (and different), the project's script, brief and clean-takes plan come too, but a file already in the target workspace is kept.
- **Safety:**
  - The copy is written under a temporary name and checked file by file against the source before it gets the project's folder name.
  - Every media file the timeline uses must be in the source, or nothing is copied.
  - A project already in the target is refused, and nothing is overwritten.
- **Move or copy:** without `--move` the source stays (a copy). With `--move`, once the copy is checked, the source is retired the way deleting a project does: a `deleted` marker first, so a tab still open on the old server cannot save it back, then the folder into that data folder's `trash/`. Close the project's tabs first.
- **Output:** stdout is one JSON object, `copied` or `moved`, with each project's `files`, `bytes`, `media` (files the timeline uses), `archived`, `workspaceFiles`, `target` and, for a move, `retired`, plus `failed` with a reason per project. The exit code is 1 when any project failed.

## What the user points at ("fix this")

The user selects what is wrong in the editor, switches to their agent and says "fix this". The editor writes `AGENT_WORKSPACE/selection.json` about 250 ms after the selection, the playhead, the open scene or the open project settles. The same object is in the snapshot as `selection`:

`{projectId, sceneId, activeSceneId, playhead, selected:[...], updatedAt}`
- `selected` lists the selected elements in the same shape as the snapshot (address, timing, params), each with its `track: {id, name, type}`.
- When the selection exceeds 5,000 clips or the 4 MiB payload limit, `selected` contains the prefix that fits and `truncated: true` marks it as partial. Ask the user to narrow the selection if the complete set matters for the edit.
- `playhead` is in seconds, in the open scene. Inside an open compound clip, times are relative to its content.
- With no project open, the file is `{projectId: null, sceneId: null, activeSceneId: null, playhead: null, selected: []}`.
- `updatedAt` is set by the server when it writes the file. A selection is only valid for its `projectId`: compare it with the snapshot's project before using it. If the editor tab was closed, the file keeps the last selection, so an old `updatedAt` means the user may have moved on.

Resolve "this" in this order:
1. Unresolved notes the user just added (`notes`, newest first). A duration marks a time range. A `box` marks an area of the picture, and `elements` lists the visible candidates under it at the note's start, topmost first.
2. The `selected` elements.
3. The element or elements under the `playhead`.

Change only those elements, in one draft with the `projectId`, then reply to or resolve the note.

## Media from links (sections, not whole videos)

A part of an online video (for example 20 seconds of a 3-hour stream) can be used without downloading the whole video. yt-dlp downloads only the requested range and re-encodes it with key frames at the cuts, so the file starts exactly at the requested time. For a range over the configured limit, ask for a shorter section. Running live streams are refused until their replay exists. Files land in `AGENT_FILES_ROOT/retrieved/`, cached by link and range. Each new cache entry publishes media and source details together in an asset folder. Use the returned relative path for the media. Older cache paths continue to resolve.

The `retrieve.ts`, `sfx.ts` and `music.ts` commands accept `--timeout SECONDS`. A timeout or Ctrl+C cancels the command and reports the interrupted stage. API requests cancel on disconnect. Jobs remove their scratch files after their subprocesses stop. An identical request that is still waiting can continue a shared download. If yt-dlp is configured to use a cookie file, it uses a private copy for the job.

- **In a draft or bundle:** use an asset with `url` instead of `path`: `{url, start, end | duration, type, name, height?, audioOnly?}`. Times are seconds, `1:02:03` or `1h2m3s`, and `start` defaults to the link's own `t=`. The editor fetches it before applying the draft. `draft-result.json` reports `retrieved: [{path, name, source}]` for that op, so later drafts can reuse the `path`. Element times (`trimStart`) are relative to the section: 0 is `start`.
- **Without the editor:** `bun apps/web/scripts/retrieve.ts section <url> [--start T] (--end T | --duration T) [--height N] [--audio-only]` prints the same result as JSON. `bun apps/web/scripts/retrieve.ts frame <url> [--at T] [--width N]` saves one frame (JPEG) under `retrieved/frames/`, so you can look before fetching a section.
- **HTTP:** `POST /api/agent/retrieve` with `{kind:"section", url, start, end|duration, height?, audioOnly?}` or `{kind:"frame", url, time, width?}`. Errors are `400` (bad request) or `502` (the tool failed), with `{error}`.
- **In the UI:** the link button in the Assets panel ("Add from a link").
- **Files from web pages:** dropping an image, video or sound dragged from another web page (an image search result, any `<img>`), or pasting an image link, saves it to `retrieved/web/` and adds it. Search-result links (`imgurl=`) resolve to the full image. `POST /api/agent/retrieve` `{kind:"file", url}` does the same for agents; its result has `mime`, the type read from the file's own bytes. Only images (PNG, JPEG, GIF, WebP, AVIF), videos (MP4, MOV, WebM) and sounds (MP3, WAV, Ogg, FLAC, M4A) up to 100 MB are accepted, whatever the server's Content-Type says. SVG is refused. Links and every redirect must point at public addresses (see the network policy above). A drop holding several images adds up to 10 of them. Copying clips in the editor puts a marker on the system clipboard, so pasting gives back the clips, not an image copied earlier.

Settings, in `apps/web/.env.local` or the environment:
```
BOPENCUT_YTDLP=yt-dlp                       # or a command, e.g. "python -m yt_dlp"
BOPENCUT_FFMPEG=ffmpeg                      # or a full path to ffmpeg
BOPENCUT_YTDLP_COOKIES_FROM_BROWSER=        # e.g. firefox, for sites that need a login (a browser chosen in the home page's Accounts tab comes first)
BOPENCUT_VIDEO_ENCODER=libx264              # h264_nvenc, h264_qsv, h264_amf, h264_videotoolbox use the GPU
BOPENCUT_RETRIEVE_HEIGHT=1080               # maximum video height
BOPENCUT_RETRIEVE_MAX_SECONDS=1800          # longest section allowed
BOPENCUT_RETRIEVE_MAX_MB=4096               # data one yt-dlp run may receive from the sites
BOPENCUT_RETRIEVE_MAX_MINUTES=60            # time one yt-dlp run may take (decimals allowed)
```
Links must point at public addresses. Links to this machine or the local network are refused unless `BOPENCUT_ALLOW_PRIVATE_URLS=1` is set. An address counts by its value, so an IPv4 address written inside an IPv6 one is checked as that IPv4 address. Web files and sounds are checked again when the connection opens, so a name whose DNS answer changes after the first check is still refused. yt-dlp, and the ffmpeg it starts, go through a local proxy that connects only to public addresses. A redirect, manifest, media or caption link that leads to this machine or the local network then fails with an error naming that host. While this proxy is used, a proxy set in yt-dlp's own config is not; `BOPENCUT_ALLOW_PRIVATE_URLS=1` turns the proxy off as well. Each yt-dlp run (a section, frames, a transcript, online music or a cookie check, with the ffmpeg it starts) is stopped once the sites have sent it more than `BOPENCUT_RETRIEVE_MAX_MB`, counted at the proxy, or once it has run `BOPENCUT_RETRIEVE_MAX_MINUTES`; the error names the limit. Without the proxy only the time limit applies. Playlist pages are refused, and a video link that also has `list=` takes only that video. Browser requests to the agent API must come from the editor's own origin (same host and port); clients without an `Origin` header, such as CLIs, are allowed.

Users are responsible for having the rights to the media they fetch.

## Sound effects

Sounds come from two sources:
- **`library`:** the user's own sound folders, in this order:
  - `AGENT_FILES_ROOT/sfx/`, where fetched sounds are saved
  - every folder in `BOPENCUT_SFX_DIRS`, separated by `;` on Windows and `:` elsewhere
  Matching uses the file name and its folder names. Every word of the query must match.
- **`myinstants`:** myinstants.com, with no account or key. A downloaded sound is peak-normalized to -1 dBFS into `AGENT_FILES_ROOT/sfx/myinstants/` (`BOPENCUT_SFX_NORMALIZE=off` keeps it as downloaded). From then on it is part of the library.

How to use them:
- **In a draft or bundle:** an asset `{sfx:"vine boom", type:"audio", name, sfxSources?:["library"|"myinstants"]}` uses the best match. The library is searched before myinstants. Leave out the element `duration` to play the whole sound. `draft-result.json` reports `sfx: [{path, name, source, pageUrl?}]`, so later drafts can reuse the `path`.
- **Without the editor:**
  - `bun apps/web/scripts/sfx.ts search <query> [--source library|myinstants] [--limit N]` lists matches.
  - `find <query>` saves the best match.
  - `get <source> <ref>` saves one result.
  All print JSON with the asset `path`.
- **HTTP:** `POST /api/agent/sfx` with:
  - `{kind:"search", query, sources?, limit?}`, which returns `{results:[{source, ref, name, tags, previewUrl, pageUrl?}], errors}`. A failing source is listed in `errors`, and the others still answer.
  - `{kind:"get", source, ref}` or `{kind:"find", query, sources?}`, which return `{path, name, source, pageUrl?, cached}`.
  `GET /api/agent/sfx-file?ref=` streams a library sound for previews.
- **In the UI:** the Library tab of the Sounds panel. The plus button adds the sound at the playhead.

## Audio fades

Audio clips and the sound of video clips accept `params.fadeIn` and `params.fadeOut` (seconds). The fade-in rises from silence and the fade-out falls to silence at the end of the clip. Both combine with `volume` and its keyframes, and they apply in playback, export and the waveform. They are edited in the Audio tab of the properties panel. Compound clips do not have fades yet.

Audio clips and the sound of video clips also take an audio effect: `params.audioEffect` is `muffled` (as if through a wall), `echo` (repeats 0.22 s apart) or `radio` (a radio or phone voice), with `params.audioEffectAmount` from 0 to 100 (default 50; for muffled, more amount muffles more; for echo, louder repeats; for radio, a narrower and rougher voice). It works on the clip's sound after its volume, ends with the clip (an echo does not ring past its end), and sounds the same in preview and export. `none` or no `audioEffect` removes it. Neither is keyframed, and compound clips do not take it.

## Music

A query must include at least one letter or digit. Songs come from two sources:
- **`library`:** the user's music folders. These are `AGENT_FILES_ROOT/music/` plus `BOPENCUT_MUSIC_DIRS`, and matching works the same way as for sound effects.
- **`online`:** a yt-dlp search, or any song link as the `ref`. Only the sound is fetched. Live streams and anything longer than `BOPENCUT_MUSIC_MAX_SECONDS` (default 900) are left out.

A fetched song is loudness-normalized (`BOPENCUT_MUSIC_LOUDNESS`, default -16 LUFS; `off` keeps it as fetched). It is saved with its title, uploader and page under `music/online/`, and from then on it is part of the library.

- **In a draft or bundle:** use an asset `{music:"nocturne op 9", type:"audio", name, musicSources?:["library"|"online"]}`. The library is searched before online. `draft-result.json` reports `music: [{path, name, source, pageUrl, uploader}]`.
- **Without the editor:** `bun apps/web/scripts/music.ts search|find <query> [--source library|online]`, or `music.ts get <source> <ref or link>`.
- **HTTP:** `POST /api/agent/music` with `search`, `get` or `find`, shaped like the sfx kinds. `GET /api/agent/music-file?ref=` streams a library song.
- **In the UI:** the Music tab of the Sounds panel.

Users are responsible for having the rights to the music they use.

## Ducking (music under voices)

Ducking is written as `volume` keyframes (dB) on the music element, so each step can be moved or deleted in the editor.

1. **Ask for the keyframes:** `POST /api/agent/duck` with `{music:{duration, start?, baseDb?}, voices:[{path, start, trimStart?, duration}], amountDb?: -12, attack?: 0.15, release?: 0.5, thresholdDb?}`.
   - `voices[].path` is relative to `AGENT_FILES_ROOT`, for example a `retrieved/` section or a library file.
   - `start` values are timeline seconds.
   - The speech threshold is automatic unless `thresholdDb` is given.
2. **Read the result:** `{segments, keyframes:[{path:"volume", time, value}]}`. Times are relative to the music element.
3. **Apply them:** put the keyframes on the music element's `add` (or bundle element) as its `keyframes`.

Close sentences are joined, so the music stays down between them.

Without the editor: `bun apps/web/scripts/duck.ts --music-duration 30 [--music-start S] [--base dB] [--amount dB] --voice <path>[@start[+trimStart]][:duration] ...`.

## Camera shake

Visual elements (video, image, text, sticker, graphic and compound clips) take a shake that is added on top of their own transform. Position, zoom and rotation keyframes stay as they are.

- `shake.intensity`: maximum offset in project pixels (0 = off). It is keyframable, so a hit can decay.
- `shake.frequency`: shakes per second, default 8.
- `shake.rotation`: maximum rotation in degrees, reached at the strongest intensity (the base value or the highest keyframe). When intensity is keyframed, rotation scales down with it.
- `shake.seed`: picks the pattern. The same seed always shakes the same way.

Typical settings:
- **Hit:** intensity 30, frequency 12, rotation 2, with intensity keyframes from 30 to 0 over 0.4 s (`keyframes:[{path:"shake.intensity",time:0,value:30},{path:"shake.intensity",time:0.4,value:0}]`).
- **Hand-held:** intensity 3, frequency 1.5, rotation 0.3 over a whole shot.

The settings are in the Transform tab of the properties panel. Preview and export render the shake the same way.

## Draft reliability

**Locked clips.** The person can lock a clip (its right-click menu) or a whole track (the lock in the track header). The snapshot marks them `locked: true`, on the element or on its track. Plan around them: an op that would change a locked clip (`set`, `animate`, `replace`, `delete`, `group`, `ungroup`, `split-layout`, `transition`), add to a locked track, or cut away or trim a locked clip in a `cut` is refused with an error that starts with `locked:`, and the draft's other ops still apply unless it is `atomic`. A `cut` may move locked clips up with the rest of the timeline; its result then has `lockedShifted`. In the editor, locked clips are not dragged, trimmed, split or deleted until they are unlocked.

**Readiness.** The editor is *ready* when the project is loaded, loading its stored media has finished, and every change is saved to disk. The editor opens a project once the media its timeline uses are in and loads the rest of the bin behind it, so `mediaCount` (the media loaded so far) can still grow while `mediaLoaded` is false: wait for `mediaLoaded` (or `ready`) before reading the bin as complete. The sync snapshot reports `ready`, `mediaLoaded`, `mediaCount`, `missingMedia`, `pendingSave` (a change not yet in `project.json`), `saveError` (last save failed, else `null`), `savedAt`, `syncedAt` (when this snapshot was taken; until now `savedAt` meant that), and `seq` (with live sync, the event of the op log this timeline is; else `null`). A snapshot the server wrote after applying a draft itself has `editor:"server"` (see *Drafts with no tab open*). `savedAt` is the last write of *this* project to disk: on open, the stored project's last save; afterwards only successful writes move it.

**Missing media.** A stored media file that cannot be read when the project opens does not block readiness: it is listed in `missingMedia:[{id,name,error}]` (the editor shows a toast with *Retry*; `window.agent.retryMissingMedia()` does the same and returns what is still missing). A file removed from the project folder while the project is open becomes missing the same way (and a missing one put back is read again) when the editor tab comes back into view, when an export starts, and on `retryMissingMedia()`: the editor looks at the folder then, never on a timer. While anything is missing, a frame request is refused: `frames-result.json` gets `{rev, files:[], error, missingMedia}` once per `rev`, unless the request has `allowMissing:true`. After a successful retry the same request is processed.

**Switching projects.** Every opened project has its own save state, so nothing of one project is ever written as, or reported for, another. The next project is read before anything of the open one changes: if it cannot be read, the open project stays as it was and keeps saving. When it opens, the unsaved edits of the project being left are taken as they are at that moment and written in the background (retried on failure), so a switch never waits for a save and never drops an edit. A project is read again only after its earlier edits are on disk: reopening the open project, or one closed a moment ago, first writes what is pending (if that fails, it does not open and says why), and a read that an edit overtook is read again. Renaming a project goes through the same rule (the open project is renamed in the editor and saved with its timeline). A rename of a stored project is applied to the copy on disk at the moment it is written, so it never puts an older timeline back. Deleting a project waits for a write in progress, so no write can bring it back; while it runs, the project does not open (it says it is being deleted), and a project deleted in another tab is not created again by this tab's saves (they report an error); if the delete fails, the project and its media stay and saving goes on. While a project loads, nothing is saved except changes the load itself makes (such as a new thumbnail), and those are written once it is done. Of overlapping opens only the newest one takes effect. Leaving the editor does not wait for a save; the browser warns before leaving the page while any project still has unsaved changes. Two tabs editing the same project still follow the rule that the latest save wins (see issue #42).

**Save failures.** A failed save is retried automatically after 1, 2, 4, 8, and 16 s (no edit needed); the toast shows the error. If the last retry fails too, the toast stays with a *Retry* button; while the server does not answer at all, the open project is also tried again every 30 s. `ready` stays false and `saveError` is set until a save succeeds. The snapshot is re-sent whenever readiness changes. `draft.json` and `frames-request.json` are only picked up while ready: a draft or frame request written while media are loading waits instead of running against a half-loaded project. Wait for `ready: true` before trusting a snapshot or frame of a large project.

**One project session.** A draft belongs to the project that was open when it was queued (for the poller: when it started reading `draft.json`; a project opened during that read leaves the draft for the next poll). If another project is opened before it runs or while its assets load, it is not applied (`applied:false`, its imports are removed), and a draft whose `projectId` is not the open project is refused the same way. Media reused by `mediaId` are checked again right before the commit.

**Assets first, all or nothing.** Drafts run one at a time (also `window.agent.applyDraft` calls). Once another project is opened, a draft of the closed project only finishes its own work there (an upload, the rollback, its save and result), and drafts for other projects no longer wait for it; a draft for the same project, opened again, still waits for it. Every icon, asset, and `mediaId` a draft uses is loaded before the timeline changes. Imported assets stay private until the draft commits: they are saved to storage marked `staged` and are not in the project's media, so nothing else can use them in the meantime (another tab opening the project skips staged media unless its timeline uses them). The commit clears the mark. If any load fails (file missing, media cannot be saved, unknown `mediaId`), **nothing is applied**: every import the draft attempted is deleted again (also a half-saved one), the toast says *not applied*, and `draft-result.json` has `applied:false` and `rolledBack` with one entry per op: the ops that failed carry `error` (every failing element, by `agent_id`/name), the others `skipped:true` with an `error` naming the first op that held them back. The top `error` names the failed ops first, by number (from 1), kind and name, with their reasons (up to three, then how many more), so the cause is the first thing to read: fix those ops or leave them out and resend. `cleanup:{removed:[ids], failed:[{id,error}]}` lists what was deleted; `rolledBack:false` means some imported files could not be removed (the error says how many). Imports used only by ops that failed are removed the same way when the rest of the draft applies. A draft that deletes clips and adds their replacements can no longer lose the clips because the replacements' assets failed.

**Op failures.** Without `atomic`, an op that fails in the timeline (no match, invalid keyframe, …) is skipped and the rest applies, as before. With `{…, atomic:true}` on the draft, any failed op cancels the whole draft (`applied:false`, the other ops `skipped:true`). Use `atomic` whenever ops depend on each other.

**Saved before reported.** After a draft applies, the project is saved, then `draft-result.json` is written with `applied:true`, `saved` (true once `project.json` on disk has the change), and `savedAt` (both for the draft's own project). `saved:false` comes with `saveError` (the write failed or did not finish in time; it keeps being retried, also after another project was opened). A draft applied while its project is still loading is saved once the load is done. `saved:true` means the project on disk is at least as new as the draft, including any later edit such as the user's Undo. Imports of the draft are promoted (their `staged` mark cleared) once a write that contains the draft is on disk, also when that is a later retry, and only those the written timeline uses.

**`replace`.** `{op:"replace", match, element:el, track?:{name, type?}}` deletes the matched element and puts `el` in its place in one op, so it either fully happens or not at all (and ripple editing sees one replacement, not a removal). Unset `agent_id`, `name`, `start`, and `duration` are taken from the replaced element, so the new one keeps its agentId and span; keyframes are not carried over. Without `track` it goes on the replaced element's track when its type fits there (a compound replacing a clip on a video track), otherwise on a track of that name. `el` may be a compound (`el.compound`), use `asset` or `mediaId`. The result has `element` (the new one) and `replaced:{sceneId,id}`.
```json
{"op":"replace", "match":{"agentId":"scene-5"}, "element":{"name":"Scene 5", "compound":{"elements":[
  {"agent_id":"label", "name":"Label", "text":"Label", "start":0, "duration":3, "track":{"name":"Text", "type":"text"}}]}}}
```

**`replace-media`: a new file, the same clips.** Use it when a file was rendered again or a better take is found. Never overwrite a stored media file in the data folder: its thumbnails, waveforms and cached frames would stay old.

```json
{"op":"replace-media", "mediaId":"<the old file's media id>", "asset":{"path":"renders/logo-v2.glb", "type":"model", "name":"Logo v2"}}
```

- **Which clips.** `mediaId` replaces the file in every clip that shows it, in every scene under the draft's root, compound content included. `match` replaces it in one clip.
- **The new file.** `asset` loads it like an add's asset. `toMediaId` uses a file already in the project.
- **What each clip keeps:** its place, length, trim, speed, keyframes, effects, settings and agentId.
- **How the trim fits the new file.**
  - If the new file is long enough, the same part of it plays.
  - If the trim no longer fits, it moves back and the clip keeps its length.
  - If the new file is shorter than the clip, the clip gets shorter (its start stays, no ripple).
  - Images and 3D models have no length, so only the file changes.
- **Kinds that fit:** a video clip takes a video, an audio clip an audio or video file, and an image clip an image or 3D model.
- **Refusals.** The op fails if any clip showing the file is locked, or if no clip shows it.
- **The old file stays in the media bin.**
- **The result:** `mediaId` (the new file), `from` (the old one), `elements` (the clips' addresses) and `fits`. `fits` has one entry per element: `kept`, `moved-trim` or `shortened`.

In the editor: right-click a clip and choose **Replace media** (that clip only), or right-click a file in the media bin and choose **Replace file** (every clip showing it). Either way it is one Undo step.

**Keyframes in `set`.** `{op:"set", match, keyframes:[{path, time, value, interpolation?, easing?}], keyframesMode?:"merge"|"replace"}`. `time` is in seconds relative to the element (clamped to its span, after any `start`/`duration` change in the same op); `interpolation` (`linear` default, `hold`, `bezier`) is the segment that starts at that key. `easing` shapes the curve from that key to the next key of its path, as a graph editor curve the person can still change:
- names: `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out`, `out-back` (overshoots, then settles);
- `bounce`: lands on the next value like a dropped ball. It bounces back three times, each lower (to 75%, 94% and 98% of the way), then settles. No single curve can do that, so it adds six keyframes between the two, each arc a parabola, which the person can edit like any keys. It works on a number property only; a key that is not a number fails the op;
- or `[x1, y1, x2, y2]` of a CSS `cubic-bezier`, x within 0..1 and y free (beyond 0..1 for an overshoot), so a design's own cubic curves carry over exactly.

The same `easing` works on the keyframes of `add` elements. An unknown easing fails the op. A key with no next key, or a segment whose value does not change, keeps its curve. `merge` (default) adds keys and overwrites a key already at the same time; `replace` first removes every keyframe of the element (all paths), so `keyframes:[]` with `replace` clears them. Paths are as in `add`: `opacity`, `transform.positionX`/`Y`, `transform.scaleX`/`Y`, `transform.rotate`, a graphic's own parameter by name (e.g. `drawProgress`), an effect layer's own setting by name (e.g. `intensity` of `blur`, `temperature` of `color-adjust`), and `scale` for both axes, as a multiple of the element's current static scale. A path the element cannot animate, or a value that path cannot use, fails the op; the same holds for the keyframes of `add` and `replace` elements, nested ones included. The whole draft stays one Undo.

**Reusing media: `mediaId`.** In `add`, `compound`, and `replace` elements (and inside compound content), `mediaId` (the id of media already in the project: every snapshot element that uses media reports its `mediaId`; or `editor.media.getAssets()` in the console) can replace `asset`: nothing is re-imported and the element points at the same media. It must exist, or the draft is not applied. An `asset` whose `path` names a file the project already imported (same path, size and modification time, and no other `words`) also reuses that media instead of storing the file again, also in a later draft.

**Frame rate.** The project frame rate is never changed by agent imports: a bundle sets it with `fps` (default 30; e.g. `"fps":30` or `29.97`) and imported footage with a higher frame rate does not raise it; draft assets do not change it either. Media dropped by hand in the editor still raise it to the fastest footage (upstream behaviour), now with a toast saying so.

## Other changes from upstream
- Dropped GIFs are converted to silent video with the configured FFmpeg command. Transparent GIFs use VP9 WebM and opaque GIFs use H.264 MP4.
- Fix: preview interruption on effect tracks (`effect_pass_groups`).
- Removed: React Scan, Next dev indicator, databuddy analytics.

## Work modes

A project can say what it is for: `mode` is `editing`, `creating` or `generating`, or absent (older projects, or the person has not said). Read it from `list_projects` (`mode`), the snapshot (`projectMode`, null when absent) or the bundle you write (`mode`). It can change later, so read it again before a long piece of work. Each mode sets what comes first:

- **editing**: existing footage made watchable for its purpose (clips for short video from a long recording, a podcast tidied from a long session). **Speed of output comes first**: many usable results, fast. Start from the footage and its words (`transcript-view`, `silence-plan`), cut to the point, add captions. Review for what breaks a clip (chopped words, a missing payoff, unreadable captions), not for polish, and hand back after one tidy pass.
- **creating**: content that starts from a script, with most visuals (animation, 3D, motion graphics) built by the agent as a draft that the person edits and the agent then tidies. **Story and output are balanced**: follow the script's beats, keep the draft complete enough to edit, and spend a second pass on what the person changed. The script is wherever the person keeps it (a file in the agent workspace or a project note); ask once if you cannot find it.
- **generating**: video made by generation models from a script and a chosen style. **The story comes first**, because generating is cheap: spend the passes on the script, its hook and its turns before generating, and regenerate a shot rather than polish it. The editor has no generating tools yet.

Without a mode, ask what the project is for when it changes what you would do; otherwise follow the person's request.

## Preferences

Before assembling a bundle or draft, read the general `PREFERENCES.md` in `AGENT_PREFS` and the project/channel `AGENT_WORKSPACE/PREFERENCES.md`, if present. Both files are private and are not stored in the repository. The editor does not read them.

Human edits are logged in `AGENT_WORKSPACE/edits/<projectId>.jsonl`. Run `bun apps/web/scripts/edits-summary.ts <AGENT_WORKSPACE> [other workspace...]` (add `--json` for JSON, including `ruleCandidate`). Write a new rule only when a pattern appears in three separate edits; changes made by one action count once. Each rule includes the rule, evidence with counts and projects, and date; the human may edit or delete it. See `PREFERENCES.example.md` for an example.

## Notes and frames

Ruler bookmarks also serve as notes: press the bookmark button at the playhead (select an element first to associate it), then double-click the marker to enter text, duration, color, resolve, or delete it. Agent markers are orange; resolved markers are gray.

**Ask the agent to check** in the timeline's right-click menu adds such a note. On a clip it spans the clip and lists it in `elementIds`; on the ruler or an empty part of a track it marks that frame. The note text starts as "Please check this part." (or the editor language's version) and opens selected, so the person can type what to check instead. A note already at that frame is opened unchanged. Treat these as requests for a critique: look at frames across the note's span, then reply in the note or fix it in a draft. Snapshot `notes` contain `{id,text,start,end?,elementIds,replies,author,resolved,createdAt,outdated?}`; times are in seconds. `outdated` lists why an open note may no longer apply: `elementsGone` (a clip in `elementIds` was removed or replaced), `newerMedia` (a clip under the note plays media made after the note, such as a new recording) and `emptySpan` (nothing plays there any more). The editor shows such notes faded with the reason. An outdated note is not a request: ask the person, or resolve it, before acting on it. Old bookmarks without text are excluded from the notes list.

Choose **Point at an area** in the preview toolbar or an open note, draw on the paused image, enter text, and save. Escape cancels the draft. The corner handles can be dragged or adjusted with the arrow keys. A note's box appears when its marker is open or hovered. The saved `box:{x,y,width,height}` uses fractions of the canvas measured from its top-left corner, so preview zoom, pan, and canvas resizing do not change it. Older builds can open the timeline. A save from an older build that strips unknown bookmark fields can remove the box.

Starting playback, seeking, changing scenes, or starting a voice-over cancels an unsaved area. Timeline shortcuts are suspended during area editing. The form sits below the picture, and Enter confirms.

Notes inside reachable compound scenes carry `sceneId` even when they have no box. Their times are relative to the content scene.

Area notes also carry `sceneId` and `elements:[{id,name,type}]`. This list is separate from manually associated `elementIds`. It omits hidden tracks, hidden elements, and zero-opacity elements. A track's audio mute setting has no effect on its visual candidates. Overlap uses transformed element bounds and sampled coverage of the active mask, including feather. The list describes candidates under the box, including covered candidates behind the topmost one.

Add `{op:"note", text, start, end?, match?:[{agentId}|{id}]}`, `{op:"resolve-note", id, sceneId?}`, `{op:"reply-note", id, text, sceneId?}`, or `{op:"delete-note", id, sceneId?}` to draft `ops`. `delete-note` removes only a note the agent wrote that the person has not replied to (and not changed since `basedOn`); the person's notes and answered notes stay. Replies and resolutions search reachable scenes, including compound contents. Include the note's `sceneId` when its ID is shared by copies. With `basedOn`, the owning scene's note is checked for changes. The result includes the note ID and status per operation in `draft-result.json`, and the whole draft remains one Undo. Because bookmarks use one position per frame, additions at an existing position are rejected and reported.

Write `frames-request.json`: `{rev:"capture-1", times:[0,1,2], width:960}`. `rev` may contain only letters, digits, `_`, or `-`; times must be within the timeline. `width` is optional (default 960, maximum 4096). Frames are rendered at the project's resolution, then resized with their aspect ratio preserved. The saved frame may be narrower than requested if its height would exceed the device limit. Frames show the root timeline (see *Compound clips for agents*) with compound clips rendered from their content, also while the human has a compound open. The active editor processes requests when no drag is in progress; `frames-result.json` contains `{rev,files:["frames/capture-1/0.jpg",...],projectId}` after all frames are saved. The pictures appear in `frames/<rev>/` together with that result; a cancelled or failed request leaves none behind (they wait in `frames/.staging/` until then). Use a new `rev` for each request.

To capture a note, use `{rev:"note-view", noteId:"<id>", sceneId:"<scene id>"}` or `bun run agent frames --note <id> --scene-id <scene id>`. The scene ID is optional when the note ID is unique. The render uses the note's start in its own scene. Area notes return an outlined full frame in `files`, the normalized `box`, and a clean `crop` JPEG path with an edge up to 768 pixels. A note without a box returns the ordinary full frame. Use a note ID in place of times, elements, or a comparison request.

Frames of the current timeline use the root, scene contents, canvas, background, and frame rate held when the request was picked up. Edits and scene switches during the batch do not change these inputs. Closing, switching, or reopening the project before the batch finishes returns an error with `files:[]`. Media removed during rendering are reported in the affected frames' errors.

**Frames of a past state, and before/after pairs.** A frames request can name a timeline state:
- `state` renders that state instead of the timeline now; `compare` also renders a second state at the same times. Each is `{syncedAt:"<a snapshot's syncedAt>"}` (the timeline as that snapshot showed it) or `{draft:"<rev>", side:"before"|"after"}` (just before or just after a draft applied).
- Example: `{rev:"check-1", times:[2.5], compare:{draft:"d-7", side:"before"}}` gives `files` (now) and `compare` (before the draft): `frames/check-1/2.5.jpg` and `frames/check-1/2.5-compare.jpg`.
- A past state renders with the canvas, background and frame rate it had. If media it shows (on visible tracks of its root timeline and in the visible compound clips there; sounds and hidden content do not count) were removed since, the request is refused with their names, and a frame whose media are removed during the batch is listed in `errors` (a frame without them would look right but is not). Add `projectId` to keep another project from answering: with it, only that project answers (an error if the state is not its own). Without it, a request that names only another project's snapshots or drafts is left for that project.
- At most 64 frames per request (times, doubled with `compare`). A time a state cannot show (outside its timeline, or an empty timeline) is listed in `errors:[{time, variant?, error}]`; the other frames are still rendered.
- The editor remembers the states of its last 64 snapshots and the last 16 drafts of each project in this session (without decoded audio). An unknown or malformed state refuses the request: `frames-result.json` gets `{rev, files:[], error}`. Each rev is answered once, also if an older rev is written again.
- An invalid `times` list or `width` also receives `{rev, files:[], error}` when `rev` is usable. Requests without a usable `rev` are ignored.

## Cuts that never chop a word

A media file can carry its spoken words (from a transcript), in seconds of the file: `[{text, start, end}, ...]` (at most 100,000 words of up to 200 characters).
- Give them with the asset (`asset: {path, type, name, words:[...]}`; for a file used several times, words on any reference count) or attach them to project media with the draft op `{op:"words", mediaId, words}`. Words are stored with the media before the timeline changes and put back if the draft does not apply (words that cannot be put back are listed in `cleanup.failed` as `words:<mediaId>`, and `rolledBack` is false); Undo does not remove them (they describe the file). Later ops of the same draft already use them, also the words of a file the draft imports. A `words` op for media that is not in the project fails the draft.
- `cut:"words"` on a top-level `add` element or a `set` op moves a start that falls inside a word back to the word's start, and an end inside a word on to its end, so the whole word plays. The clip is placed as usual first (defaults included), and keeps its place on the timeline. A cut that moves out of one word into an overlapping one moves on until it is out of all. Its duration becomes whole frames, rounded up unless that reaches into the next word or past the end of the file, then down if the word still plays to within 20 ms, else left exact. It works on video and audio clips whose media have words, also retimed ones (a clip at 2× plays twice its duration of source). A snapped end that would run into the next clip on the track fails the op (ripple does not push clips): make room first. `cut` inside a compound or a `replace` is refused. With `basedOn`, a `cut:"words"` set counts as touching `trimStart` and `duration`.
- **Cut at a named word:** `startAtWord` and `endAfterWord` on a top-level `add` element or a `set` op start the clip where that word starts and end it where that word ends, in whole frames that never cut a word (same rounding as above). A word is `"punchline"` or `{text:"punchline", occurrence:2}`: matched on its text, case and punctuation around it aside (`Nggak?` = `nggak,`; inside a word it counts, so `3,5` is not `35`), counting from the clip's start (the end word from the new start). Example: `{op:"set", match:{agentId:"clip-3"}, endAfterWord:"punchline"}`. On a `set` they replace `trimStart`, `duration` and `cut`; on an `add`, `startAtWord` replaces `trimStart` and `endAfterWord` replaces `duration` (omit them). The result names the words used (`startWord`, `endWord`). A word that is not found, or that runs past the end of the media, fails the op and says so, and so does an added clip that would then overlap another one.
- **Cut a range out:** `{op:"cut", start, end}` (root timeline seconds, put on whole frames: the start rounds up and the end down, so what stays on either side is not cut into; the result gives the `start` and `end` used) removes what plays in [start, end) on every track of the root timeline (video, audio, captions, graphics) and moves everything after it up by `end - start`, so the timeline stays gapless. A clip across a boundary is split there like the editor's split (fade-in kept on the part before, fade-out on the part after); a clip that starts inside the range and goes on keeps its id, and a clip across the whole range keeps its id on the part before, while the part after gets its own agentId (`<agentId>~after`, or `~after2`, `~after3`, … when that one is taken, as when one clip is cut several times). The parts keep the clip's name. Notes after the range move up; notes inside it move to the cut, one frame apart; a note's span follows the timeline. The result has `removed`, `trimmed`, `shifted` (counts) and `kept` (addresses of the trimmed parts that stay, with `cutWarnings` for those whose new cut falls inside a word). With `basedOn`, a clip the user changed in any way since the snapshot is never cut away or trimmed, and one the user moved is not moved. A range shorter than a frame fails. Compound clip contents are not cut (the compound clip on the root is, as one clip). To keep speech whole, take `start`/`end` from the media's words. People do the same cut in the editor: I and O mark In and Out at the playhead (the ruler's right-click menu marks where it was opened), the ruler shows the marked range, and Shift+Delete (or the menu's **Cut marked range**) cuts it out of every track of the open timeline, notes included, as one Undo step; Alt+X clears the marks.
- Every op result lists `cutWarnings:[{elementId, edge:"start"|"end", at, word}]` for a video or audio clip it touched whose cut still falls inside a word (`at` in source seconds). The sync snapshot lists `cutWarnings:[{edge, at, word}]` on each such clip (no `elementId`: it is the clip's), also for cuts the user made.
- A cut within 20 ms of a word's edge does not count (word timings are not that exact).
- In the editor, resizing a clip whose media have words also snaps its edge to word edges (starts on the left, ends on the right), placed at whole frames from the edge (where a resize can land) and rounded outwards, so the snapped edge never lands inside the word; a mark that would land inside another word is left out.

## Live sync between tabs (experimental)

With `BOPENCUT_LIVE_SYNC=1`, every editor tab of a project shows the other tabs' timeline changes about a second after they are saved. Each tab's save says which event it was based on, and the server merges it. Changes to different clips, or to different fields of one clip, all stay; when two tabs change the same field, the first save wins and the other tab shows that value. The project's name and settings are merged too: a save changes only the ones its tab changed, so a tab that has not seen another tab's rename or settings change does not put the old value back (when both tabs change the same one, the later save wins). After its next save, such a tab shows the stored name and settings without a reload, unless it changed them itself in the meantime. A whole-project save from elsewhere (a tab without sync, a bundle import) makes every tab load the timeline again.

- Ops (`src/sync/ops.ts`) are small changes that carry the value they replace, for example `element.set startTime from 12.4 to 13.0`. The server keeps them per project, numbered, in `projects/<id>/ops.jsonl`.
- `GET /api/sync/<projectId>/head` answers `{seq, enabled}`. `GET /api/sync/<projectId>/events?after=N` streams the events after N as server-sent events. `POST /api/sync/<projectId>/ops` with `{tab, ops, actor?: "agent", force?}` applies ops and answers `{seq, refused}`; a refused op comes with the stored value it would have replaced. With live sync off it answers 409 and changes nothing. With `actor: "agent"`, the person's edits on agent-made clips are kept as in drafts.
- Agents can use the same ops over MCP (`read_timeline`, `apply_ops` and `read_changes`) or the CLI:
  - `bun run agent read-timeline --project-id ID [--scene-id ID] [--track-ids A,B] [--element-ids A,B]`;
  - `bun run agent apply-ops --project-id ID --file ops.json [--force]` (a JSON list of ops, or `{ops}`);
  - `bun run agent read-changes --project-id ID --after SEQ`.
  - The answers are the same as over MCP.
- **Undo takes back your own changes only.** Once another tab's change has come in, Undo and Redo apply just that step's own ops (`invertOps`), checked against the timeline as it is now. A change another tab made to the same field since stays, and the editor says so. Without changes from other tabs, Undo works as before.

## Words for recorded takes

When the server has a speech-to-text key, every take saved by the editor's voice-over recorder gets its words in the background, one take at a time, and they are stored with the take's media like the words of `voice`. With them, resizing a take snaps to word edges, a split inside a word warns, and `transcript-view`, `silence-plan` and the narration tools read the take.

- **Settings** (server only, in `apps/web/.env.local`): `GROQ_API_KEY`, or `BOPENCUT_GROQ_KEY_FILE` with the path of a file that holds the key. `BOPENCUT_WORDS_LANGUAGE` (for example `id`) fixes the language; unset, the service detects it. `BOPENCUT_WORDS_MODEL` defaults to `whisper-large-v3`, and `BOPENCUT_WORDS_ENDPOINT` to Groq's OpenAI-style transcription endpoint. The key never reaches the browser. The take's audio, as mono 16 kHz MP3, is sent to that service.
- **Prompt:** the project's script lines that the take's name covers (`Voice 3 · A03–A05`, plus the next line), or the start of the script, so names and terms come out spelled as written.
- **Word edges:** the recogniser often stretches a word over the pause after it. Pauses found by ffmpeg in the same pass (quieter than -40 dB for 0.18 s) move such ends back to where the voice stops, and early starts forward to where it starts again.
- **API:** `GET /api/agent/words` answers `{available}`. `POST /api/agent/words` with `{projectId, mediaId, name?}` answers `{words, model}` for that stored media, in seconds of its source file, or `{error}` (409 without a key, 404 for media that is not stored). It does not store the words; the editor stores them for the take's project.

## Voice-over cuts stay extendable

A cut that lands too close to a breath, a syllable, or a pause should open again when the editor drags the clip's edge. That works only if the clip plays the whole recording.

- **One clip per kept span, on the whole take.** When you cut a recording into lines, pick takes, or drop outtakes, add one draft `add` element per kept span. Its `asset` is the full recording (or `mediaId`, once it is in the project), `trimStart` is where the span starts in that recording, `duration` is the span's length, and `start` is its place on the timeline. Never write a span to a new file (ffmpeg `atrim`, a rendered line), and never write `project.json` yourself. The editor keeps the rest of the recording behind each clip (`trimStart` before it, `trimEnd` after it), so its left and right handles open up to the recording's ends.
- **A line made from several takes** is several clips side by side, each on the recording it comes from. Spans from different files are fine; give each span its own `asset`. Where two spans meet, one bounds the other: shortening one makes room to open the other.
- **Crossfades and loudness go on the clips.** Use `params.fadeIn`/`fadeOut` (see *Audio fades*) or `volume` keyframes at the seams, and `params.volume` (dB) per clip for loudness, not a rendered crossfade or normalised file. Processing that has to be rendered, such as denoise, goes into one processed copy of the whole recording, with the same length and timing as the raw one, so the same `trimStart` values still apply.
- **Clips that are already files of their own** stay as they are and keep playing. To make one extendable, you need the original recording and a reliable map from the clip to its span in it. With both, a draft `replace` with that recording as `asset` and the span's `trimStart` keeps the clip's place and length.

## Split layout (game on top, facecam below)

`{op:"split-layout", match:<a video clip>, facecam:{x,y,width,height}, split?, gameX?}` makes the vertical layout of stream clips from one 16:9 clip (root timeline, vertical canvas such as 1080×1920; a landscape project is refused, because a draft does not change the canvas). `facecam` is the facecam's part of the picture in fractions from its top left; find it with `get_frames` first. `split` is the game's share of the height, 0.3 to 0.8 (default 0.6). The clip itself becomes the game: it fills the top window with the whole height of the picture and keeps the sound. The window shows only part of the picture's width (about half at 0.6); `gameX` is where that crop starts, from 0 (the left edge) to 1, and by default it is centred or, when that would show part of the facecam, moved to the side away from it. A silent copy on a new top track, `agentId` `<the clip's agentId>~facecam` (returned as `facecam`), fills the bottom window with the facecam part. Each window is a rectangle mask locked to the canvas (`canvasLocked: true`: centre and size in canvas fractions), so the clip can later move or zoom behind it, for example to follow a face, while the window stays put. Transform keyframes on the clip are replaced; other keyframes and effects stay. The editor has the same as **Split into game and facecam (9:16)…** in a video clip's menu, which also makes a landscape canvas vertical.

**Following the face.** The facecam copy remembers its part of the picture (`reframe.facecam`). **Follow the face…** in its menu (editor only, for now) asks for a click on the nose: the editor reads the facecam part ten times a second, follows the nose through the clip, and writes `transform.positionX/Y` keyframes plus a zoom, so the nose stays at the window's centre. The zoom is the least that keeps the nose centred for 95 % of the clip, from 1.15× up to 1.6× (a small facecam or a face that moves far needs more); beyond that, near the facecam's edge, the window stops and the nose moves off centre, so the window never shows the game. A click on a flat part of the picture (no detail to follow) is refused. The keyframes are ordinary and editable; one Undo removes them. Where the nose is not found (a hand in front, a cut), the window holds still, and the editor says how much of the clip that was.

## Transitions

`{op:"transition", match:<the clip after the cut>, type, duration?, color?, easing?}` adds a transition into the matched clip from the clip before it on its track (root timeline). The matched clip and its track must be visible. A continuation skips hidden outgoing clips. It is made of ordinary, editable parts (nothing is locked or baked, and the preview and the export render it the same way). `duration` is in seconds (default 0.5, at most 5, rounded to whole frames, at least 2 frames, and never longer than the clip it leads into). `easing` (as for keyframes: `linear` by default, `ease-in-out`, `[x1, y1, x2, y2]`, ...; not `bounce`) shapes each fade or slide of it. In the editor, the person does the same from a clip's right-click menu (*Transition in*: a kind, a length and *Even* or *Smooth*); choosing another kind or length there replaces the transition, and *None* removes its parts and a slide-in.
- `flash` (white) and `dip` (black, or `color:"#rrggbb"`): a full-canvas shape on the track "Transition flashes" just above the clip's track, centred on the cut, fading in to the cut and out after it (opacity keyframes; at the very start of the timeline it starts at full strength).
- `crossfade`: the end of the clip before continues for `duration` on a track "Transitions" just above the clip's track (a video track, or a text or graphic track for a title or a shape): a copy that starts where the clip before was cut, starting as the clip ended (its animated opacity, position and volume at its last frame), with an opacity keyframe to 0. Of clips ending at the cut, the one drawn on top is continued. The clips themselves do not move. It needs footage after the end of the clip before; with less than `duration`, the transition is as long as the footage allows (the result has the `duration` used), and with none it fails (use `flash` or `dip`).
- `slide-left`: the same continuation slides out to the left (position keyframes) while the matched clip slides in from the right (position keyframes on it; refused when it already animates its position).
- The result has `type`, `duration` and the address of the added part (`element`). Its agentId is `<agentId of the clip>~<type>`. A transition is refused if a part with that agentId already exists. A transition at another cut reuses the track just above when it has that name and kind, is visible and free there and, for video, muted (not muted, for a continuation with sound).
- Sound: a continuation (`crossfade`, `slide-left`) keeps the sound of the clip before when that clip plays its own: a video with its source audio on, not muted, on a track that is not muted, and without a `fadeOut` of its own. It then plays on under the next clip and fades out over the transition (`fadeOut` the part's length, on a "Transitions" track that is not muted). Otherwise the part is silent. The next clip's sound is not changed, and `flash` and `dip` change no sound (use `fadeIn`/`fadeOut` on audio clips).
- The parts belong to the matched clip: each stores its id (`transitionOf` in the snapshot), and edits to that clip, in a draft or in the editor, carry over in the same step (one Undo takes back both). Deleting the clip deletes its parts. Moving it, or trimming its start, moves them by as much, unless the same edit moved the part itself; a part moved before 0 s loses what would be there. A part never runs past the clip's end: a clip trimmed shorter cuts its parts there (pieces split off the clip in the same edit count as the clip, so a split inside a transition leaves it whole), a clip trimmed to the playhead passes its parts to the piece that is left, and a clip a `replace` op swaps passes them to the new clip. Hiding the clip, or its track, hides its parts in the preview and the export. Locked parts stay as they are. The clip before the cut is not linked: changing it leaves a crossfade as it is. Parts from before the link follow by their agentId (`<agentId of the clip>~<type>`). A copy of a part is a plain clip and follows nothing.

### Animation presets

`animate:{in?, out?}` on an element (bundles, draft `add`), or the draft op `{op:"animate", match, in?, out?}`, gives a visual clip an in and an out animation. Each side is a preset name or `{type, duration}` (seconds, 0.05 to 10):
- in: `fade` (0.3 s), `pop` (grows past its size and settles, 0.35 s), `impact` (comes down from 1.6x and lands, 0.25 s), `blur` (from blurred, 0.4 s), `typewriter` (text only: the letters appear in reading order, 1 s).
- out: `fade` (0.3 s), `fall` (drops a quarter of the canvas and tips over 8°, 0.5 s), `dissolve` (blurs, grows a little and fades, 0.5 s).
- `none` removes that side's preset.

A preset is a setting of the clip (the params `animation.in`, `animation.inDuration`, `animation.out`, `animation.outDuration`; `"none"` for no preset; also in the editor's Animation tab), drawn on top of the clip's own opacity, transform and effects; the clip's keyframes are never changed. Raw `params` with these keys (`set`, elements) are checked like `animate`. An in preset runs from the clip's start and an out preset up to its end, so trims and speed changes keep them in place; when both would not fit, both are shortened alike and leave the clip whole for a moment (so an in preset completes on a drawn frame). A split keeps the in preset on the left part and the out preset on the right part (like audio fades); ungrouping a trimmed compound clip drops the preset of a side that was cut off; copies keep both. A transition's continuation starts as the clip looked at the cut (presets included) and has no presets of its own. The selection box in the preview shows the clip's own position, not the preset's motion.
- `typewriter` is for text: the letters appear in reading order (right-to-left text from its right edge); a line mixing both directions appears whole once typed; underlines appear with the whole text. The text param `typewriter` (0 to 1, keyframable) does the same by hand.
- The op's result has `animate:{in, out}` (each `{type, duration}` or null). With `basedOn`, the op is stale when the user changed a side it sets since the snapshot.

## Evidence shots (a screenshot with highlights)

`{op:"evidence", agent_id?, name?, image | mediaId, start, duration, boxes:[{x, y, w, h, at, hold?}], track?, style?}` shows a screenshot and points at parts of it. The image is shown full (fitted to the canvas, as an image clip is by default), then zooms to each box in turn at its `at`, and a highlighter mark is drawn across the box once the zoom arrives. Everything it makes is ordinary and editable, and the whole op is one Undo.
- `image` is a file (as `asset` on `add`: a path under `AGENT_FILES_ROOT` or a section); `mediaId` reuses an image already in the project. It must be an image.
- `start` and `duration` are root timeline seconds. Boxes are fractions of the image from its top left (`x`, `y`, `w`, `h`, inside the image); `at` is seconds from `start`. At most 24 boxes.
- The zoom makes a box fill `style.fill` of the canvas (0.2 to 1, default 0.7), at most `style.maxZoom` (default 4), and moves it to the centre, but only as far as the zoomed image still covers the canvas: a box near an edge stays off centre, and no empty edge shows. Each move holds until the box's `at` and takes `style.move` seconds (default 0.6, eased). The image clip gets `scale` and `transform.positionX/Y` keyframes; it goes on `track` (default a track named "Evidence").
- Each box's highlighter is a see-through rectangle exactly over the box (`style.color` default `#ffe14d`, `style.opacity` 0.5, multiply blend so the text stays readable) on the track `style.highlightTrack` (default "Highlights"). It is drawn left to right in `style.draw` seconds (default 0.35; `transform.scaleX` and `transform.positionX` keyframes) and stays until the next box's `at`, or for `hold` seconds. Its agentId is `<agent_id>-mark-<n>`.
- `style.zoom:false` keeps the image still and only highlights the boxes; `style.highlight:false` only zooms.
- Find the boxes with `get_frames` or by reading the screenshot itself first; a box that misses the text is marked exactly where it was asked for.
- The result has the image clip (`element`) and the highlighters (`highlights`).
```json
{"op":"evidence", "agent_id":"release", "name":"Release note", "image":"shots/release.png", "start":12, "duration":7,
 "boxes":[{"x":0.05, "y":0.38, "w":0.6, "h":0.05, "at":1}, {"x":0.05, "y":0.55, "w":0.5, "h":0.1, "at":4}]}
```

## Freeze frames

`{op:"freeze", match:<a video clip>, at, duration?}` holds the clip's frame at `at` (root timeline seconds, put on the nearest frame, inside the clip) for `duration` seconds (default 2, at most 60, whole frames), like **Freeze frame** in the editor's toolbar. The clip is split at `at`, a still of that frame (read from the clip's own media, after its trims and speed, and saved as image media named `<clip> freeze <seconds>s.png`) holds there, and the rest of the clip plays after it. The still keeps the clip's look at that moment (transform, opacity, effects and masks, with keyframed values fixed there) but has no sound and no in or out animation.
- What starts at or after `at` on the clip's track moves right by `duration`. With ripple editing on in the editor, every track does; with it off, other tracks (voice, captions) stay, so plan a matching gap or `cut` if they must stay in sync.
- The still's agentId is `<agentId>~freeze` and the part after it `<agentId>~after`, numbered (`~freeze2`, `~after2`, …) when taken already (at the clip's first frame there is no part before, and the clip itself plays after the still).
- The frame is read before the timeline changes, like an asset: if it cannot be read, nothing in the draft is applied. If the clip changed meanwhile so that `at` no longer shows that frame, the op fails (resend).
- A locked clip is refused (`locked:`); with `basedOn`, a clip the user changed since the snapshot is left alone.
- The result has `at`, `duration`, `sourceTime` (the moment of the file frozen), `element` (the still) and `after`.

## Finding moments in long footage

A payoff often has no words: a reaction, a jump, a crash, a cut to something unexpected. A transcript-only pass misses it. `bun apps/web/scripts/footage-index.ts --file PATH` (a path, or one under `AGENT_FILES_ROOT`) reads cheap signals in one ffmpeg pass and lists the windows worth a closer look, best first:
- **Signals:** scene changes, moments much louder than the 20 s before them, and, with `--words WORDS.json` (a list of `{text, start, end}` in seconds of the file), reaction words (`--keywords a,b` to set your own) and bursts of fast speech. A cut with no words around it, or with quiet sound when there are no words, is marked `silent-visual`.
- **Windows:** signals within `--gap` seconds (default 6) form one window, from `--pre` seconds before the first (default 4, the setup) to `--post` after the last (default 3, the payoff), at most `--max` seconds (default 45). Several kinds of signal together rank higher. Each window lists its signals with their times, so you can say why it surfaced.
- **Closer look:** `--sheets` writes a four-frame contact sheet per window (`footage-index/<fingerprint>/window-N.jpg` in the agent workspace) for a vision check. Look at the shortlisted windows only, then fetch exact frames or ranges for the ones you keep. Report how many windows you inspected.
- **Speed:** the signals are kept per file content in `footage-index/` in the agent workspace: a second run with other options reads nothing again (`reusedIndex: true`; `--fresh` reads again). Decoding skips frames no other frame refers to, which finds the same cuts in about half the time; `--hwaccel cuda` decodes on the GPU, and `--keyframes` is a quick, coarse pass that misses cuts between keyframes. An audio-only file gives loudness (and word) signals only.
- Stdout ends with a JSON summary: `duration`, `windowsFound`, `coverage` (the share of the recording the listed windows cover) and `sheetsWritten`; `--json` prints everything as one object, `--top N` sets how many windows (default 12).

**Reviewing highlights with the person.** When the long recording is a clip on a project's main timeline, the person can pick the highlights there before anything is cut:
1. `bun apps/web/scripts/highlights.ts propose --project-id ID --clip AGENT_ID_OR_ID [--top 8]` (and the index options `--pre`, `--post`, `--gap`, `--max`, `--scene`, `--keyframes`, `--hwaccel`, `--fresh`) indexes the clip's media (read through the editor's server, nothing copied; the index is shared with `footage-index.ts`) and adds one note per window over the part of the recording the clip plays, as one draft. Each note's span is the window, and its text starts with `Highlight N` and says why it surfaced.
2. The person plays each note, keeps it to use that window, moves it or changes its duration in the note's popover for more setup or a later end, or deletes it to skip. Their own notes are left alone.
3. `bun apps/web/scripts/highlights.ts cut --project-id ID --clip AGENT_ID_OR_ID [--track Highlights]` turns the highlight notes left over the clip into a rough cut: the parts of the recording, in timeline order (notes that overlap or touch become one part, so nothing plays twice), back to back on a new track after everything on the timeline, each with the recording's sound and source handles to trim longer or shorter. AgentIds are `<clip>~highlight-N`. It is one draft and one Undo; the answer has the `cuts` (seconds of the file) and the draft result.

## Exports for agents

Write `export-request.json` to get a finished video file without a browser download: `{rev:"export-1", name?, format?:"mp4"|"webm", quality?:"low"|"medium"|"high"|"very_high", fps?, includeAudio?, projectId?, allowMissing?, size?, bitrate?, loudness?, preview?}`. `includeAudio:false` (CLI `--no-audio`) gives a video-only file.
- **Video size:** `size` is the video's shorter side in pixels, from 144 to 4320. A 1080 × 1920 canvas at `size:540` exports at 540 × 960, a quick copy for reviews. A size above the canvas's draws the timeline at that size with the same layout, for a sharper upload: a 1920 × 1080 canvas at `size:1440` exports at 2560 × 1440, with text and graphics drawn at that size and video sampled from its source. Both sides stay even for MP4. A size the graphics device cannot draw is refused (`sizeOverLimit`). `preview:true` means `size:540` and `quality:"low"`, unless they are given. The CLI flags are `--size N` and `--preview`, and the MCP `export_video` takes `size` and `preview`. The result's `width` and `height` are the video's.
- **Bitrate:** a quality preset targets a bitrate that follows the video size (`very_high` is about 12 Mbps at 1080p for MP4) and rises with the frame rate above 30 fps. The encoder is asked to hold the bitrate constant, because hardware encoders asked for a variable rate spent half of it on busy game footage. `bitrate` sets the video bitrate in Mbps (0.5 to 200), for example `bitrate:24` for a 1440p upload. The CLI flag is `--bitrate N`, and the MCP `export_video` takes `bitrate`. The bitrate is a ceiling, not a fill level: the encoder spends fewer bits on a picture that needs fewer (flat graphics, little motion), where the quality is already near lossless, and the full rate on detailed footage. The finished result says what it used: `video: {requestedMbps?, targetMbps, measuredMbps, note?}`, with a `note` when it used less than 85% of the target. Re-encoding such a file to a fixed bitrate only makes it larger.
- **Stalls:** every step of an export must settle within 60 s: drawing a frame, encoding a frame or a block of sound, mixing the next block of sound, and starting or finishing the file. A step that does not settle fails the export with where it stopped, for example `The export stalled at frame 312 (10.37 s): rendering did not finish in 60 s`, instead of the job waiting forever. If it stops at the same place again, look at the clips there.
- **Loudness:** `loudness` brings the audio to an integrated loudness in LUFS (-40 to -5), for example `loudness:-14` for YouTube, TikTok and Instagram, or -16 for podcasts. The CLI flag is `--loudness N`, and the MCP `export_video` takes `loudness`. In the editor it is under Audio in the export panel.
  - **How it works:** the export first mixes the whole timeline once to measure it (ITU BS.1770, like FFmpeg's `ebur128`). It then puts one gain on the mix, before the peak limiter, so the balance between voices, music and effects stays as mixed.
  - **Peaks:** with a target, the limiter's ceiling is -1.5 dBFS instead of just under full scale. The limiter takes some of a large gain back on loud peaks, so the export measures the limited mix again and corrects the gain, at most twice.
  - **How close it gets:** within a few tenths of an LU. A very dynamic mix (game footage with loud hits) lands up to about half an LU under the target.
  - **The result:** `loudness: {target, before, gainDb, after}`, where `after` is the mix that was encoded. AAC adds a little between samples: on game footage at `very_high` the true peak measured about +0.2 dBTP, and more at `low`.
  - Measuring adds one to three passes over the audio (not the video), so the export takes a little longer. It needs the audio (`includeAudio` not false).
- **Checks on the way:** a frame is checked about twice a second of video. When frames stay pure black for 3 seconds where a video, image, sticker or text clip should show, the export stops with an error naming the time ("black from 11.33 s"); the graphics device stopped drawing, so export again (on a laptop with two GPUs, with the dedicated one). Black where nothing shows, and black under shapes or effects, is left alone. A hidden render page that fails while its code loads fails the job at once with that error, instead of waiting until the render times out.
- **No video encoder:** before it draws anything, the export asks the browser whether it can encode the video at that size, first as the browser prefers and then in software. A browser that cannot (a Chromium build without H.264, for example) fails at once with `This browser cannot encode MP4 video at 1920 × 1080. Choose another format or a smaller size, or export in Chrome or Edge.` For a CLI or MCP export, an editor tab that cannot encode hands the job to the hidden browser below, which answers that error only if it cannot encode either.
- The CLI gives an open editor for that project the first chance to render. If no tab takes the request within a few seconds, it uses the saved project in a hidden Chrome or Edge and closes the browser when the command ends. Set `BOPENCUT_BROWSER` to choose an installed browser executable. The separate profile lives in `BOPENCUT_DATA/.render-browser` or, if the data folder is read-only, `AGENT_WORKSPACE/.render-browser`.
- The hidden browser requests a high-performance GPU for both export and frame capture. The CLI prints its graphics adapter vendor once when the browser makes it available. Set `BOPENCUT_RENDER_GPU=low-power` in the CLI environment or `apps/web/.env.local` to use the browser's usual adapter selection, including when the hidden browser cannot start with the default. The accepted values are `high-performance` (default) and `low-power`.
- The CLI uses the same request and result formats inside a job folder and returns the final JSON on stdout. The workspace request and result files belong to the direct-file workflow. One CLI render runs against a server at a time. Others wait in a queue, first come first served, up to 8 of them; a ninth request is refused. While a render waits, its stage reads `waiting in the render queue (N ahead; the running render is …)`. That stage changes as the running render progresses, so `--timeout` counts the wait as progress. A waiting render leaves the queue when its command is interrupted. The MCP tools `export_video` and `get_frames` use the same queue, so agents need no locks of their own. Interrupt it with Ctrl+C. The hidden browser needs graphics, a video encoder for export, and media it can read without retrieval or GIF conversion. Open the editor to render inputs that require those steps.
- `--timeout` applies to gaps in progress. Encoding, finalizing, uploading, and capturing each frame report their own stages. Repeated stages and heartbeats do not extend the timeout. The CLI reports the last stage if a job stalls.
- The open editor exports the root timeline (also while the user is inside a compound clip) once per `rev`, with the project's canvas, and the frame rate given or the project's. Defaults: mp4, very high quality, with sound. It waits until the project is ready (loaded and saved). If a source used in the export is unavailable, `export-result.json` lists it under `missingMedia`. After restoring the files, pass that array to `window.agent.retryMissingMedia(missingMedia)` to reload stored files, then submit a new `rev`. The new export fetches library audio again. Use `allowMissing:true` to explicitly allow an incomplete export. Browser downloads also require confirmation to export with missing media.
- MP4 requires an even canvas width and height. Choose WebM or adjust the project canvas if either dimension is odd. Export keeps the final frame when the timeline ends between frame boundaries. MP4 shortens that sample to the timeline end within the container's timing precision. WebM keeps the nominal frame duration, so the file can extend to the next frame boundary. The reported `duration` is the timeline length.
- The file goes to `AGENT_WORKSPACE/exports/<name>.<format>`. The default name is the project's name and the local time. An existing file is never overwritten: the next one is `<name> (2).<format>`.
- `export-result.json` shows `{rev, projectId, tab, status:"exporting", progress, updatedAt}` while it runs (updated at most every 2 s), then `{rev, projectId, tab, status:"done", file, bytes, format, quality, width, height, fps, duration, seconds, updatedAt}` (`seconds` = how long the export took), or `{rev, projectId, tab, status:"error", error, updatedAt}`; `status:"waiting"` (see below) means no tab could take it yet. The final answer is never replaced: nothing is written for that `rev` after it, and a `rev` with a final answer is not exported again (also after a reload or from another tab). Use a new `rev` to export again.
- An export request waits for a tab with ready graphics. If graphics becomes unavailable after a tab claims a request but before export starts, the tab removes its own claim and leaves the same revision pending. An export that was already running ends with an error if it loses the graphics device.
- While it waits, an open tab without graphics says why in `export-result.json`: `{rev, projectId, tab, status:"waiting", graphics:"starting"|"recovering"|"unavailable", message, updatedAt}`. This is not an answer and not a claim, so keep waiting. `unavailable` will not pass by itself: its `message` names the cause, and **Retry graphics** in the editor (or reloading it) starts graphics again. The note is written once per graphics state. With several tabs open, the note shows the tab whose graphics are closest to ready. It is never written over a running export or a final answer, nor for a request that has since been replaced. The next tab that takes the request replaces it.
- One editor tab exports a request (`tab` says which). If that tab stops reporting for 60 s (closed or crashed), another tab takes the request over.
- The video is the timeline as it is when the export starts; edits made during the export are not in it. Closing the project or opening another one during the export stops it (`error:"cancelled: ..."`).
- One export runs at a time: the request waits while the user exports from the export button, and the button waits while the agent's export runs (a notice in the editor says so).
- With `projectId`, only that project answers; another project leaves the request alone.
- Encoding uses the browser's video encoder (hardware when the browser offers it). The browser writes the video to a file in its private storage as it encodes and uploads that file, so memory use does not grow with the video's length; the file is removed after the upload. A page without that storage (opened over plain HTTP from another device) holds the full file in memory instead, capped at 4 GiB. An export that runs out of disk space fails with an error that says so. The server accepts uploads up to 8 GiB. Use a real directory for `exports/`.

**A series as one video.** For a video made of several projects (parts kept small so long timelines stay responsive), run `bun apps/web/scripts/series.ts --projects ID1,ID2,... --name NAME` with the export options (`--quality`, `--size`, `--bitrate`, `--loudness`, `--fps`, `--url`, `--timeout`). Give `--loudness -14` and every part is brought to the same loudness, which removes most of the `loudnessSpread` below. It exports each part in order through `agent export` (the same render queue, so the editor tab can stay closed), then joins them with ffmpeg without encoding again into `exports/NAME.mp4`. It needs `BOPENCUT_FFMPEG` or `ffmpeg` on the PATH. Stdout is one JSON object with `file`, `duration`, the `parts` (each with its project, file, `start`, `duration` and integrated `loudness` in LUFS), `loudnessSpread` (over about 2 LU the volume jumps between parts: fix the quieter part's levels before publishing), `seams` (black frames found within half a second of each join), and `chapters`, one `m:ss Name` line per part from the project names, ready for a YouTube description. `chapterWarnings` lists parts shorter than YouTube's 10 s chapter minimum. Without ffmpeg the parts are still exported and the answer has `status: "parts-only"`.

**Asset facts across a series.** What an agent finds out about a media file (tags, a note, spans that must not be shown and why) is kept once in `asset-facts.json` in the agent workspace, per file *content*: the same stock clip imported into several parts shares its facts, whichever project it was looked at in. Scanning stays the agent's job; record the result so no later agent scans the same file again.
- `bun apps/web/scripts/assets.ts tag --project-id ID --media-id M [--add a,b] [--remove c] [--note TEXT | --clear-note]` (tags are kept lowercase).
- `bun apps/web/scripts/assets.ts ban --project-id ID --media-id M --reason TEXT [--start S] [--end E]`: seconds of the file; without `--start`/`--end` the whole file. `unban ... --index N` (as listed, from 1) or `--all` removes them.
- `bun apps/web/scripts/assets.ts list --projects ID1,ID2,... [--unused | --used] [--tag TAG] [--json]`: one row per file in the parts' bins, with how often each part uses it and its facts. `--unused` shows what is not used in any part yet, for picking fresh footage instead of repeating a clip in another part.
- `bun apps/web/scripts/assets.ts check --projects ID1,ID2,... [--json]` lists every clip that plays a banned span (any overlap, after its trim and speed) and exits with 1 when there is one: run it before exporting a series.
- Drafts check the same facts: an op that makes a clip play a banned span (an `add`, a `replace`, a compound's contents, or a `set` that trims or speeds a clip into one) fails with an error that starts with `banned:` and gives the reason; the draft's other ops still apply unless it is `atomic`. A clip that already plays a banned span is not refused for an unrelated change. Pass `force:true` on the op only when the person agreed to show it.
- All commands take `--url` (default `BOPENCUT_URL` or `http://127.0.0.1:3000`); they read the projects through the editor's server and need no open tab. A file is recognised by its size and its first and last megabyte.

## Changes for agents

Write `changes-request.json` to learn what changed, as values:
- `{rev:"changes-1", since:"<a snapshot's syncedAt>"}`: everything that changed after that snapshot.
- `{rev:"changes-2", draft:"<rev>"}`: `draftChanges` (what that draft changed) and `changes` (what changed after it, usually by the user).

Add `projectId` to make sure only that project answers (an error if the snapshot or draft is not its own). Without it, a request about another project's snapshot or draft is left for that project. The editor answers once per `rev` in `changes-result.json`: `{rev, projectId, syncedAt, since|draft, changes:[...], draftChanges?:[...]}`, or `{rev, error}` for an unknown snapshot or draft. Each change has `kind` (`set`, `add`, `delete`), `elementId`, `agentId`, `agentMade`, `name`, `track`, `sceneId`, `path`, `elementType`, `field`, `from` and `to`, in seconds, the same as the edit log. `field` is `element` for an add or delete (`from`/`to` hold its timing, `params`, `keyframes` and `caption`), else `startTime`, `duration`, `trimStart`, `trimEnd`, `track` (name), `trackId`, `sceneId` (moved into or out of a compound by group/ungroup), `caption` (words, timings, highlights), a params key such as `content`, or `keyframes.<path>`. Compound clip contents are included, also the compound clip a group creates. Opening another scene of the project is not a change. At most 5000 changes per list (`draftTruncated:true` on `draftChanges`, `truncated:true` on `changes`, beyond that). The answer's `syncedAt` is a snapshot of the timeline at that moment, usable as the next `since`, as `basedOn`, or as a frames `state`. For each change, request a before/after frame pair with `compare` (see above).

## 3D models
Assets with `type:"model"` accept GLB or glTF with embedded resources. A file that is cut off or damaged, is not glTF 2.0, or points to separate files is refused at import with that reason (`The 3D model file is incomplete or damaged`, `This is not a glTF 2.0 model`, or the embedded-resources message), so it never reaches the timeline. An embedded picture (texture) the browser cannot decode does not stop the import: the editor warns, and the model is drawn without it. On an element, use `model3d:{params:{rotationY:0,modelScale:1,cameraDistance:3.5,cameraFov:45,lightIntensity:2,lightX:3,lightY:4,lightZ:5}}`; `rotationX/Y/Z` are in degrees. Numeric parameters can be animated through `keyframes` (e.g. `path:"rotationY"`). Transform and opacity work as for image elements. `modelPlacement` says where the model sits:
- `"fit"` (default): centred on its bounding box and scaled to fill a square in the middle, turning around its middle.
- `"file"`: as stored in the file, with its own units, position and origin, drawn over the whole canvas. Models placed this way with the same `cameraDistance` and `cameraFov` line up as in the scene they came from. `rotationX/Y/Z` and `modelScale` turn and scale the file's single top node around that node's own origin (with several top nodes, around the scene's origin). Export each object of a scene as its own GLB, its top node at the object's place and its origin at the object's pivot, so every object is its own clip that can be moved, turned and keyframed.

A model's own glTF animations play with the clip: second 0 of the animation at the clip's start, each animation once, holding its last frame. `modelAnimation: "still"` holds the first frame instead. The params apply on top of the animation, so an animated object can still be turned and scaled. Bake moving parts (a character's arms, a shaking lock) into the GLB's animation, or move them on the clip as parts (below).

**Parts.** Every named node of the file (a character's arm, a lock's shackle, a fan's blades) can be moved on its own with clip params `part.<node>.<channel>`. They take keyframes like any other param.
- **Channels:**
  - `positionX/Y/Z`: an offset in the node's parent space, in the file's units;
  - `rotationX/Y/Z`: degrees, about the node's own axes and its origin, so put each part's origin at its pivot, such as a shoulder or a hinge;
  - `scale`: default 1.
- **Order:** they apply on top of the file's own animation and pose. A clip that stops setting a part puts it back as stored.
- **Node names** are the file's, as three.js reads them: spaces become `_`; `.`, `:`, `/`, `[` and `]` are dropped; a repeated name gets `_1`, `_2`.
- **In the editor:** the 3D tab has a Parts section. Pick a part (parts that move are marked •), then use Move, Rotation and Scale.
- **Posing in the preview:** the Parts section's **Pose in the preview** turns on pose mode for that clip.
  - Clicking the model picks the part under the pointer. On a rigged mesh it picks the bone that moves that spot most.
  - Dragging turns the part about its pivot: like a clock hand in the screen's plane, or with Shift like a trackball (a drag across the clip's height is half a turn).
  - The drag writes the part's `rotationX/Y/Z`: as values, or as keyframes at the playhead when that channel already has keyframes. Each drag is one Undo step.

```json
{"op":"add","track":{"name":"Chef","type":"video"},"element":{"agent_id":"chef","name":"Chef","asset":{"path":"models/chef.glb","type":"model","name":"Chef"},"start":3,"duration":4,
  "model3d":{"params":{"modelPlacement":"file"}},
  "keyframes":[{"path":"part.ArmL.rotationZ","time":0,"value":0},{"path":"part.ArmL.rotationZ","time":0.4,"value":35,"easing":"out-back"},
               {"path":"part.Head.rotationY","time":0,"value":-15},{"path":"part.Head.rotationY","time":1,"value":15,"easing":"ease-in-out"}]}}
```

**Flat light (a flat motion-graphics look).** `modelShading:"flat"` gives each face one color from a single light. It is computed in sRGB like a 2D painter, with no tone mapping and no physically based lighting:
- `lum = flatAmbient + flatDiffuse × max(0, n·l)`;
- `color = clamp(base × lum × flatGain + flatTint × (1 − lum) × flatTintAmount)`.

What goes into it:
- **The light:** `l` points from the model toward `lightX/Y/Z` (x right, y up, z toward the camera). `lightIntensity` does not apply.
- **The face:** `n` is the face's own normal facing the camera, so every triangle is flat and the file needs no normals.
- **The base color:** the material's color, texture and vertex colors, read as sRGB.

The defaults are a common flat look: `flatAmbient` 0.5, `flatDiffuse` 0.62, `flatGain` 1.06, `flatTint` `#1a0f42` (purple in the shade), `flatTintAmount` 0.55. Turning the model relights it, so put plain, unshaded base colors in the GLB (unlit materials are fine). Colors already shaded per face would be shaded twice. `"file"` (default) keeps the file's own materials and lights.

**Pixel textures.** `modelTexture:"pixel"` samples every texture of the model at its nearest texel, with no blending and no mipmaps, so small pixel-art textures (a 16 × 16 block face, a 64 × 64 character skin) keep hard pixel edges at any size. `"smooth"` (default) keeps the file's own filtering. Blockbench exports blocky models with their pixel textures and pivots as GLB.

**Blocky characters from a skin.** `bun apps/web/scripts/blocky-character.ts --skin skin.png --out character.glb [--slim]` builds a character GLB from a skin picture in the common 64 × 64 box layout (or the older 64 × 32 one, whose left limbs reuse the right ones). A skin PNG that is cut off or has no picture data is refused.
- **Size:** in skin pixels, the head is 8 × 8 × 8, the body 8 × 12 × 4, the arms 4 × 12 × 4 (3 wide with `--slim`) and the legs 4 × 12 × 4. One pixel is 1/16 unit, the feet stand at 0, and the character faces the camera.
- **Outer layer:** each part has one (hat, jacket, sleeves, trousers), slightly larger and see-through where the skin is.
- **Parts:** `Body` (turning at the hips, with `Head`, `ArmR` and `ArmL` attached), `Head` (neck), `ArmR`/`ArmL` (shoulders) and `LegR`/`LegL` (hips). `R` and `L` are the character's own right and left. So `part.ArmR.rotationX: -90` raises the right arm forward, and the parts can be posed in the preview.
- **Look:** the skin is embedded with nearest sampling, so it stays crisp. Use it with `modelShading:"flat"` for a lit blocky look.
- **Use your own skins,** not a game's built-in characters.

**Ready-made motions.** `{op:"motion", match, motion, start?, duration?, intensity?, speed?, side?, parts?}` puts a motion of a character's parts on the clip as ordinary keyframes on `part.<node>.*`, merged with its other keys, so everything stays editable.
- **Motions:**
  - `wave`: an arm swings up and out and waves at the top. Right arm by default; `side:"left"` for the left.
  - `nod`: the head nods.
  - `walk`: legs swing against each other, arms against the legs, and the figure bobs.
  - `jump`: a crouch, a spring up with the arms thrown up, the landing.
  - `talk`: small head bobs and turns on a speaking rhythm, and a hand gesture.
  - `talk` with `voice:<match of a voice clip>` speaks that clip's words: a nod on every word (bigger for long words), still in the pauses, a glance aside now and then, and the right hand opening each phrase (after a pause of 0.45 s or more).
    - The words are the voice media's own (from a `words` op, `asset.words`, or Get words in the editor), placed through the voice clip's start, trim and speed. Words the voice clip cuts off are left out.
    - Without `start` and `duration`, the motion spans the spoken words. With them, only the words inside that window are used.
    - The voice clip must be in the character's scene. It is only read, so a locked one is fine.
    - A voice without words is refused.
- **Timing:** `start` is in seconds into the clip (default 0). `duration` has a default per motion (wave, walk and talk 2 s; nod and jump 1 s). `intensity` (0–3) scales the moves, and `speed` (0.25–4) the tempo.
- **At rest at both ends:** every motion starts and ends at rest, so motions in a row join cleanly.
- **Part names:** the defaults are the blocky character's (`Character` for the whole figure, `Body`, `Head`, `ArmR`, `ArmL`, `LegR`, `LegL`). `parts:{head:"Kepala", armR:"Lengan_kanan", ...}` maps them onto another rig. The limbs are `character`, `body`, `head`, `armR`, `armL`, `legR` and `legL`.
- **The result:** `motion` and the number of `keyframes` added.

```json
[{"op":"motion","match":{"agentId":"boc"},"motion":"wave","start":0.3,"duration":2},
 {"op":"motion","match":{"agentId":"boc"},"motion":"talk","start":2.4,"duration":2},
 {"op":"motion","match":{"agentId":"boc"},"motion":"jump","start":4.6}]
```

**Keeping baked colors under flat light.** A material whose glTF `extras` has `"flatLight": false` keeps its own colors when the clip uses flat light, for parts whose shading is already in their colors (a gradient baked into a cylinder). The other materials of the model are still lit.

**Soft edge.** `modelSoftEdge` (canvas pixels, full width, 0 = none) draws the model's picture a little larger in its own colors, as if every face were also stroked with its own color: the silhouette grows by half the width on every side and its corners round off.
- It works on the rendered picture, so edges between faces inside the model do not change.
- Where two faces meet at the silhouette, the edge takes one of their colors.
- For a renderer that strokes faces with `soft × 1.8` px, give that number (for example 5.4 for `soft` 3).

**Per-face transparency.** Use the material's alpha (`alphaMode:"BLEND"`) rather than the clip's opacity. Faces then blend over one another (the loader turns off depth writes for blended materials), so overlapping faces look denser, as in a painter that draws each face with its alpha. The clip's opacity fades the finished picture as one layer.

**Blending.** The compositor blends layers on their sRGB values (8-bit textures, no linear conversion), like 2D painters and most editors. Stacked translucent shapes (a glow made of rings, a soft shadow made of discs) add up as they do there.

Lines, arrows and paths take `lineCap` (`round`, `butt`, `square`) and `lineJoin` (`round` by default, `miter` for sharp corners, `bevel`). Shapes that should add up like light (a neon line drawn as many overlapping strokes, stacked glows) go on separate elements with `blendMode:"plus-lighter"`: each adds its light to what is under it, as additive painters do.
Text takes `fontKerning:"none"` to turn the font's kerning off, so every letter keeps its own advance plus `letterSpacing`: for matching typesetting that uses fixed spacing.

Graphic elements can use `graphic:{definitionId:"line"|"arrow"|"path"|"rectangle"|"ellipse"|"polygon"|"star",params:{...}}` on a `graphic` track. `path.params.d` accepts an SVG path; `path.params.viewBox` is an optional `"minX minY width height"` string, otherwise path bounds are calculated automatically. `drawProgress` (0–1) on lines, arrows, and paths can be animated through `keyframes` with `path:"drawProgress"`. `size:[w,h]` sets display size in pixels.

Add icons with `icon:{name:"lucide:server",color:"#ffffff"}` on a `graphic` track; icon data is fetched during import and its color can be changed in the editor.
Add text with `text:"Text"` on a `text` track; text attributes can be set through `params`.

### Native styled captions

Use one text element per phrase on a normal `text` overlay track. A caption is a text element with a `caption` timing payload; text, transforms, effects, selection, copy/paste, and undo keep their normal behavior. The canonical editable text is `params.content`; snapshots also expose `caption:{text,words,approximate}`. No image assets are needed. Subtitle imports also create caption payloads with estimated word timings.

In bundles and draft `add`, use `caption:{text,words?,preset?,style?,highlight?}` instead of `text`. Draft `set` accepts a partial `caption` object (for example, only `style` or `preset`). `words` is an ordered array of `{text,start,end,highlight?}`; times are seconds relative to the untrimmed element, intervals are half-open, and words must match the whitespace-separated text. Trimming or splitting advances the timing window using `trimStart`. Gaps are allowed; overlapping or out-of-range intervals are rejected. If omitted when creating a caption, words divide the duration evenly and are marked `approximate:true`.

Editing text in the properties panel or through `set.params.content` preserves matching words in order (including their emphasis and timings). New or replaced word runs divide the available gap between retained words evenly and are marked approximate. If an insertion has no available gap, the whole phrase is redistributed. Punctuation and case edits preserve timings. Emphasis can be toggled per word in the text properties panel. Active-word color takes precedence over emphasis while that word is active.

`style` uses the same flat parameter keys as `params`. All numeric controls below, including font size, letter spacing, and line height, are keyframable using their parameter names:

- `stroke.inner.color`, `stroke.inner.width`, `stroke.outer.color`, `stroke.outer.width`: two round-join outline rings. Widths are outward radii in em (font-size multiples), not Canvas line widths; the outer radius should exceed the inner radius. Rendering order is outer, inner, fill across the whole phrase.
- `stroke.inner.widthPx`, `stroke.outer.widthPx`: pixel aliases. A positive px value overrides em. Zero uses em unless the px parameter has a keyframe channel, in which case the animated px value (including zero) wins. Remove that channel to return to em.
- `shadow.color`, `shadow.offsetX`, `shadow.offsetY`, `shadow.blur`, `shadow.opacity`: one shadow of the combined outlined text. Offsets and blur are project pixels; opacity is 0–1. Shadow opacity defaults to zero. Text transforms scale both strokes and shadows. Preview quality scales the complete result; export and agent frames remain full resolution.
- `caption.maxWidth`: wrapping width in project pixels; zero disables automatic wrapping. Captions default to 80% of the canvas width. Explicit newlines are preserved. The limit measures glyph advances and spacing; rings and shadows can extend beyond it. A word wider than the limit is kept intact.
- `caption.noOrphan`: move a word from the preceding line to avoid a final one-word line when the pair fits. Explicit paragraph breaks and the width limit take precedence.
- `caption.wordSpacing`: additional space between words in em; `caption.highlightColor`: fill for words flagged `highlight:true`.
- `caption.activeEnabled`, `caption.activeColor`, `caption.activeScale`: active-word fill and optional scale bump (1 = no bump). The bump is centered on the word and does not reflow lines. Active highlighting is off by default.
- `caption.reveal`, `caption.revealFade`, `caption.revealPop`: words stay hidden until they are spoken, then appear over `revealFade` seconds (default 0.12) and stay. The phrase layout is fixed, so nothing moves as words appear. `revealPop` scales an appearing word from that size to 1 (1 = no pop, 1.3 = a pop from 130%). Reveal is off by default and combines with the active-word highlight.
- `background.shape`: `"block"` (default) puts one box around the whole text; `"line"` gives each line its own box, as wide as that line; `"word"` gives each word its own box. The other `background.*` params (color, padding, corner radius, border, offset) apply to every box. A line's box covers only the words shown so far, so it widens as words are revealed or typed, and a word's box fades and pops in with its word and grows with the active word. Where boxes overlap, a see-through color is laid on once. Presets keep the shape.

The `highlight` shorthand is `{color,emphasisColor?,scale?,enabled?}`. It enables active highlighting unless `enabled:false`, uses `color` for the active word, defaults emphasis to that color, and defaults scale to 1. They are applied in this order, and the later one wins: element `params`, preset style, inline `style`, `highlight`. Existing `fontSize` units remain unchanged: pixel font size = `fontSize * canvasHeight / 90`. A text with no `fontSize` and no scale (in `params` or keyframes) starts at 15, made smaller when that would take more than 80% of the frame's width or height, as on a vertical frame; set `fontSize` to choose the size yourself.

**Presets.** In text properties, enter a name and choose **Save** to capture the style at the playhead. Choose a saved preset and **Apply to selected** to update all selected text/caption elements in one Undo step (also available with multiple elements selected). Applying a preset leaves text, timings, emphasis flags, and placement intact and replaces animation on the style properties supplied by the preset. Saving an existing name replaces that workspace preset. Presets are private JSON files in `AGENT_WORKSPACE/presets/*.json`, each `{ "name": "Readable", "style": { ... } }`. Names are case-sensitive; agents can create these files directly with any file name. `GET /api/agent/presets` lists them and skips files that are not valid presets. `POST` saves one; the body must be `application/json` and browser requests must come from the editor's own origin. A save replaces the file that already declares that exact name, and otherwise creates `<name>-<digest>.json`, so names that differ only in case never share a file. A preset is resolved once during bundle/draft preparation and its values are copied into the element, so later changes to the preset do not change existing elements. Missing or invalid presets report an error; a bundle import checks presets and captions before it creates the project. A finished export from the editor's Export button also saves the text styles shown in the video that no preset has yet (at most 8, the most used first; not the plain default style), named `From render: <project>` (`Dari render: …` in Indonesian), then `(2)`, `(3)`; it never replaces a preset. New text still starts in the default style. No presets or font files are bundled with the repository.

**Font files.** Put `.ttf`, `.otf`, `.woff` or `.woff2` files in `AGENT_WORKSPACE/fonts/`, or choose **Add font file…** in the font picker, which saves the file there and applies its family. Each file is one face of the family it names inside (its typographic family), with its own weight and italic, so a family's files share one `fontFamily`; a narrow or wide face keeps its own family name, and a WOFF2 file is named after its file name. Use that family as `fontFamily`. These fonts are listed first in the font picker under **Your fonts**. The preview, exports and agent frames load them from the workspace, and their names are never sent to Google Fonts. `GET /api/agent/fonts` lists them as `{family, weight, style, file, version}`. Font collections (`.ttc`) are not read.

For example, after saving a preset named `Readable`, this draft creates two phrases on the same track and adjusts one phrase without replacing it:

```json
{
  "schema": "opencut-agent-draft-1",
  "rev": "captions-1",
  "ops": [
    {"op":"add","track":{"name":"Captions","type":"text"},"element":{
      "agent_id":"phrase-1","name":"Caption 1","start":0,"duration":3,
      "caption":{"text":"Keep text editable","preset":"Readable",
        "words":[{"text":"Keep","start":0,"end":0.7},{"text":"text","start":0.7,"end":1.5,"highlight":true},{"text":"editable","start":1.5,"end":3}],
        "highlight":{"color":"#ffcc00","scale":1.05}}
    }},
    {"op":"add","track":{"name":"Captions"},"element":{
      "agent_id":"phrase-2","name":"Caption 2","start":3,"duration":3,
      "caption":{"text":"One element per phrase","preset":"Readable"}
    }},
    {"op":"set","match":{"agentId":"phrase-2"},"caption":{
      "text":"One editable element per phrase","style":{"caption.maxWidth":1000}
    }}
  ]
}
```

For a bundle, put the same `element` objects in `overlay:[{name:"Captions",type:"text",elements:[...]}]`. Seventy phrases are seventy elements on one text track, not seventy tracks or one element per word.

`group` is stored and reported as `groupId`. Click selects a group, double-click selects a member, and Ctrl+G / Ctrl+Shift+G groups or ungroups.

Preview quality can be selected in the toolbar: Full, ½ (default), or ¼. The choice is stored in the browser and does not reduce export or agent frame quality.

### Quote cards (native, editable)

A quote card is a rounded box with a frame, a small source label, and two or three bold lines in different colors. Build it from native text so the person can edit it. Never draw it as a PNG.

- **The card:** one text element.
  - Make it a `caption`, so words can take a second color (word times must not overlap, but without `caption.reveal` or active highlighting they change nothing on screen): words with `highlight:true` take `caption.highlightColor`, and the rest take `color`.
  - Line width: `caption.maxWidth`.
  - Bold: `fontWeight:"bold"`.
- **The box:** set these params on the same element.
  - `background.enabled:true`, `background.color` (the fill, or `transparent` for a frame only);
  - `background.cornerRadius` (0 to 100, % of the shorter side);
  - `background.paddingX` and `background.paddingY`;
  - `background.borderColor` and `background.borderWidth` (canvas pixels, drawn inside the box's edge; 0 for none).
- **How it fits:** the box sizes itself around the text, so it grows and shrinks when the person edits the words.
- **The label:** a second, small text element just above the box's top edge, in the same `group` as the card, so they move together.
- **A third color:** put that line in its own text element under the first, without a box, inside the same group.

```json
{"op":"add","track":{"name":"Cards","type":"text"},"element":{"agent_id":"quote-1","name":"Quote","group":"quote-1","start":12,"duration":4,
  "caption":{"text":"Harga naik 30% dalam setahun","words":[{"text":"Harga","start":0,"end":0.8},{"text":"naik","start":0.8,"end":1.6},{"text":"30%","start":1.6,"end":2.4,"highlight":true},{"text":"dalam","start":2.4,"end":3.2},{"text":"setahun","start":3.2,"end":4}]},
  "params":{"fontSize":7,"fontWeight":"bold","color":"#ffffff","caption.highlightColor":"#ffd400","caption.maxWidth":800,
    "background.enabled":true,"background.color":"#101828","background.cornerRadius":12,"background.paddingX":48,"background.paddingY":40,
    "background.borderColor":"#ffd400","background.borderWidth":6}}}
```

## Compound clips
A compound clip is an element `{type:"compound", sceneId, startTime, duration, trimStart, trimEnd, sourceDuration, params}` that points at a nested scene with `kind:"compound"` (hidden from the scene picker; regular scenes have no `kind`). The nested scene's tracks render as one layer: nested time = `t - startTime + trimStart`. `params` are the video ones: `transform.*`, `opacity`, and `blendMode` act on the whole group; `volume` (dB) and `muted` act on all nested audio (audio clips and video source audio). Nested gains add up exactly; only the final gain is clamped. Compound `volume` is a single gain for now: it cannot be keyframed (`keyframable: false`) until automation is composed into the nested mix. A compound on the main track keeps the blurred background, taken from its nested main-track media.

Track placement (content-change policy):
- A new compound goes on a video track if its content has anything visual, otherwise on an audio track (`getTrackTypeForElement` / `getCompoundTrackType`).
- A compound already on a video track stays valid whatever its content becomes; one that turns audio-only keeps playing its audio there, and moves along its track never fail.
- A compound on an audio track must stay audio-only. When its content gains visuals, it is moved to a video track with the same mute state in every scene that uses it, inside the same command, so one Undo moves it back and Redo restores the same track.

Rules kept by the scenes manager on every change:
- `sourceDuration` always equals the nested scene's duration. A clip's span (`startTime`, `duration`, `trimStart`) never changes implicitly: added content becomes `trimEnd` (the clip can then be extended); removed content leaves `trimEnd` at 0 and an empty tail until the clip is shortened.
- A change that would make a scene contain itself (directly or through nested clips) is rejected with `CompoundCycleError` before anything is applied; a batch is rolled back as a whole.
- A scene that a compound clip still references cannot be deleted.

History is scene-bound: each command remembers the scene it ran in. Undo/Redo of a command from another scene first switches the editor to that scene (like an NLE jumping to the sequence being undone), then runs there. Every change of the open scene (a switch, deleting the open scene, undoing that) goes through one transition: the outgoing scene's playhead is remembered, playback pauses, the selection is cleared, and the destination opens at its own last playhead and becomes the project's current scene. An undo is an edit, so playback does not continue in the destination scene. If that scene no longer exists and the command does not bring it back, the step is refused with a message and history stays as it is. Redoing a scene creation or an insertion that made a track brings back the same scene and track ids.

A nested scene carries `compoundOrigin: {hostTrackOrder, trackSources}`: the host track order when the clip was created and, per nested track id, the host track its elements came from. Ungroup puts each nested track back on that host track when it still exists, has room, and is muted/hidden the same way; otherwise on a separate track right next to it that keeps the nested track's state.

Console/API: `editor.timeline.createCompound({elements:[{trackId,elementId}], name?})` returns `{compound, sceneId}`; `editor.timeline.ungroupCompound({trackId, elementId})` returns refs of the restored elements. Only the visible (trimmed) part comes back, at parent times; the clip's volume and mute are folded into the restored audio, video, and compound elements (volume keys become volume keys of each of them: at every key, and 30 per second along a bent segment); its transform is not baked in. Each is one Undo step.

Duplicate and copy-paste deep-copy compound clips: each copied clip gets its own copy of its nested scene, recursively (new scene, track, element, and keyframe ids), so editing the copy never changes the original (as in CapCut). Clips copied together that shared a scene (the two halves of a split) share one copy. Copy takes a snapshot of the nested scenes, so a paste still works after the original was broken apart or deleted. Redo of a duplicate or paste brings back the same ids. A top-level copied scene takes its clip's name (e.g. "Compound clip 1 (copy)"). Inside the copy every reference follows the copy: notes (`elementIds`) point at the copied elements, and a copied inner compound's origin points at its copied parent's tracks, so breaking it apart puts its content back on the copy's tracks. A shared nested scene only arises from explicit features (today: the two halves of a split).

Copy identity policy: a copy made by duplicate or paste never keeps `agentId` (the copied clip and everything inside a copied compound), so an `agentId` always names one element: the original. Address copies by element id. Clips copied in another project are not pasted when they use media that is not in this project (the paste is refused with a message); import the media into this project first.

Naming: a new compound is named "Compound clip N" (one above the highest N in use) unless a name is given. A compound's name is its nested scene's name; renaming (`editor.timeline.renameCompound({sceneId, name})`, one Undo) renames the scene and every clip showing it.

Timeline UI:
- Create: select clips, then **Alt+G** or context menu *Create compound clip*. Break apart: select one compound, then **Alt+Shift+G**, context menu *Break apart*, or the properties panel. (Ctrl+G / Ctrl+Shift+G stay preview grouping.)
- Enter: double-click the clip (or context menu *Open compound clip*, or *Open* in the properties panel). The playhead lands on the same frame inside when it was over the clip. A breadcrumb above the timeline (`Main scene › Compound clip 2 › …`) shows where you are; click an ancestor to jump there. **Esc** first clears the selection, then goes back to the parent; the back arrow does the same. The preview toolbar shows the open compound's name. The scene picker never lists compound content; compounds are only entered from the timeline or breadcrumb.
- Look: amber clip with a layers label. Video compounds show a strip of five low-res frames of the visible window, rendered off the playback path (only while paused, after edits settle; a strip that playback interrupts stops between frames and finishes later) and cached by content and project background, so an edit at any depth refreshes it and Undo reuses the old strip. Samples in an empty tail show the empty tail. Audio-only compounds show their nested clips as bars.
- Properties: a *Compound clip* tab (name, Open, Break apart), Transform, Audio (volume in dB and mute for all nested audio; volume can be keyframed, and the keys shape all nested audio, nested compounds' curves adding up; fades and audio effects are not offered on a compound), Blending.

## Compound clips for agents

**Root timeline.** Snapshot `tracks` and `notes`, top-level draft ops, and frames all use the *root timeline*: the scene open in the editor, or, while the human is editing inside a compound clip, the user scene that contains it (the main scene first). The snapshot reports `sceneId` (the root) and `activeSceneId` (the scene open in the editor).

**Addresses.** Every element lives in exactly one scene. Its address is `sceneId` + `id`, plus `path`: the ids of the compound clips from the root down to its scene (`[]` on the root). A scene shown by several clips (for example the two halves of a split) has one path per clip; `path` is the first one (parents in the order they are first reached from the root, then clips in track order). Paths multiply with shared nesting, so at most 32 are listed per scene: such a scene's `compounds` entry has `truncated: true`, as do its elements, and their `visible` lists only cover the listed paths.

**Snapshot.** The schema stays `opencut-agent-sync-1`; all changes are additive, so readers of `tracks` keep working.
- `tracks`: the root timeline, same shape as before. Every element also has `sceneId`, `path`, and `visible`; a compound clip also has `compound:{sceneId, kind:"compound", volume, muted, sourceDuration}` (`volume` in dB, as in `params`).
- A clip played at another speed has `speed` (its rate: at `1.5` it plays `duration × 1.5` seconds of its source, so its source span ends at `trimStart + duration × speed`), and `maintainPitch: true` when its sound keeps its pitch. A clip with masks has `masks:[{type, params}]`, in the order they apply (`rectangle`, `ellipse`, `split`, `cinematic-bars`, `heart`, `diamond`, `star`, `text` or `freeform`; a box's `centerX` and `centerY` are its centre's offset from the clip's centre and `width` and `height` its size, all as fractions of the clip's size, or of the canvas with `canvasLocked: true`).
- `compounds`: the content of every compound clip reachable from the root, each scene once, in the order first reached from the root: `{sceneId, name, kind:"compound", duration, path, truncated, instances:[{path, compoundId, agentId, offset, visible:[{start,end}]}], tracks:[…same lane shape…]}`.
- Times: `start`, `end`, `duration`, `trimStart`, and `trimEnd` are always **relative to the element's own scene** (inside a compound, 0 = the start of its content). `visible:[{start,end,path}]` is where the element really shows on the root timeline, through each enclosing clip's position and trim window, one entry per path; `[]` means an enclosing clip trims it out entirely. For a compound instance, root time = content time + `offset`, inside its `visible` window.

```json
{"sceneId":"main", "activeSceneId":"main",
 "tracks":[{"group":"overlay", "name":"Motion graphics", "elements":[
   {"id":"c1", "agentId":"scene-2", "type":"compound", "start":10, "end":15, "trimStart":2, "sceneId":"main", "path":[],
    "visible":[{"start":10, "end":15, "path":[]}], "compound":{"sceneId":"s1", "kind":"compound", "volume":0, "muted":false, "sourceDuration":9}}]}],
 "compounds":[{"sceneId":"s1", "path":["c1"], "duration":9,
   "instances":[{"path":["c1"], "compoundId":"c1", "agentId":"scene-2", "offset":8, "visible":[{"start":10, "end":15}]}],
   "tracks":[{"group":"overlay", "name":"Icons", "elements":[
     {"id":"i1", "agentId":"icon-db", "start":3, "end":6, "sceneId":"s1", "path":["c1"], "visible":[{"start":11, "end":14, "path":["c1"]}]}]}]}]}
```

**Matching inside compounds.** In `set`, `delete`, `group`, `ungroup`, and note `match`:
- `{agentId}` or `{id}` searches every scene reachable from the root. If the element is found in more than one scene, the op fails as ambiguous; narrow it with `sceneId` or `path`.
- Add `strict:true` to a match to also reject repeated IDs within a scene, including compound IDs in `path`. The error lists candidate element IDs. Existing matches use the first result within each scene.
- `{agentId|id, sceneId}` searches only that scene.
- `{agentId|id, path:[…]}` searches the scene inside the last clip of `path`; entries are compound clip ids or their agentIds, from the root.
- Copies made by duplicate or paste have no `agentId` (see the copy identity policy above), so an `agentId` match always finds the original. Address a copy, and anything inside it, by element `id` (and `path`, using the copied clip's id); the snapshot shows its `agentId` as `null`.
- When a timeline split keeps both halves of a clip, the left half keeps its original `agentId` and the right half uses its new element ID as its `agentId`. Both halves retain their human edit marks. A one-sided trim keeps the original `agentId` on the surviving half.
- When both `id` and `agentId` are given, every candidate scene is searched for the `id` first; `agentId` is only used if no element has that id.

**Times in ops inside a compound are relative to that compound's content**, exactly as the snapshot reports them (`start`, `duration`, `trimStart`, keyframe times). The compound clip keeps its position and length when its content changes: added content becomes `trimEnd`, so extend the clip with a `set` `duration` if it should show more.

**New ops.**
- `add` into a compound: `{op:"add", track:{name, type?, index?, compound:{agentId}|{id}|{path}}, element:el}` adds to that clip's content (a bare `path` means the scene inside the last clip).
- `{op:"compound", agent_id, name, start, duration?, trimStart?, track:{name, type?, index?, compound?}, params?, keyframes?, elements:[el + track:{name, type?, index?}], main?, overlay?, audio?}` builds a new compound clip from element definitions in one step, for example one clip per motion-graphics scene. Each element is placed like a draft `add` (each new track goes on top, so list elements from back to front); `main`/`overlay`/`audio` follow the bundle layout instead. An element with its own `compound` content becomes a nested compound clip. `duration` defaults to the content length; `track` defaults to `{name:"Compound clips"}`; without a `name`, the clip gets the editor's next "Compound clip N". Keyframes, icons, and assets work as in `add`.
- `{op:"group", agent_id?, name?, match:[…]}` turns matched elements of one scene into a compound clip in that scene, as grouping in the UI does (the clip goes where the elements were, on a plain track).
- `{op:"ungroup", match}` puts the visible part of a compound clip's content back in its scene.

```json
{"op":"compound", "agent_id":"mg-1", "name":"Data flow", "start":4, "track":{"name":"Motion graphics"}, "elements":[
  {"agent_id":"icon-db", "name":"DB", "icon":{"name":"lucide:database"}, "start":0, "duration":4, "size":[160,160], "params":{"transform.positionX":-500}, "track":{"name":"Icons"}},
  {"agent_id":"arrow-1", "name":"Arrow", "graphic":{"definitionId":"arrow"}, "start":0.5, "duration":3.5, "track":{"name":"Arrows"},
   "keyframes":[{"path":"drawProgress", "time":0, "value":0}, {"path":"drawProgress", "time":0.6, "value":1}]},
  {"agent_id":"whoosh-1", "name":"Whoosh", "asset":{"path":"sfx/whoosh.wav", "type":"audio", "name":"whoosh"}, "start":0.4, "duration":0.8, "track":{"name":"SFX"}}]}
{"op":"set", "match":{"agentId":"icon-db"}, "start":0.2, "params":{"color":"#ffcc00"}}
{"op":"add", "track":{"name":"Icons", "compound":{"agentId":"mg-1"}}, "element":{"agent_id":"icon-user", "name":"User", "icon":{"name":"lucide:user"}, "start":1, "duration":3}}
{"op":"group", "agent_id":"captions-1", "name":"Captions", "match":[{"agentId":"cap-1"}, {"agentId":"cap-2"}]}
```

Compound clips the agent builds name their main track `Main Track`, like compounds made in the editor; `Main` reaches it by alias. Compound clips go on video tracks (or on audio tracks if their content is audio only). A compound's audio (for example a whoosh inside a motion-graphics clip) plays only on an unmuted track: tracks the agent creates for compounds are unmuted, while video tracks created for footage stay muted as before. A hidden track is silent too, in the preview and the export: what is hidden is gone, its sound included. To keep the sound of a clip whose picture is hidden, separate its audio first; the separated audio clip plays on.

**Results.** Each entry in `draft-result.json` keeps its old fields and adds addresses `{sceneId, trackId, id, agentId, path}`: `element` for `add`/`set` (and `{sceneId,id}` for `delete`); `compound` + `sceneId` (the new content scene) + `elements` (the content) for `compound` and `group`; `elements` for `ungroup`. A failed op changes nothing and reports `error`; the rest of the draft still applies (unless the draft is `atomic`; failed asset loading always cancels the whole draft, see *Draft reliability*). The result also reports the root `sceneId`.

**One Undo.** The whole draft is still one Undo step, even when it changes several scenes (the root and the content of several compound clips): Undo restores every scene the draft changed, removes the scenes it created, and brings back scenes it removed; Redo restores the draft result with the same ids. If a scene the draft changed disappeared outside history, the step is refused with a message and history stays as it is. If the draft removes the scene open in the editor (for example ungrouping the compound clip the human is editing), the root opens instead; Undo brings that scene back and opens it again at its own playhead and selection, and Redo returns to the root. The selection of changed items is part of the step, so Redo selects them again. Items changed inside a compound are shown by selecting the compound clip that contains them in the open scene.

**Bundle.** In `bundle.json`, an element in `main`, a `video` overlay, or `audio` may carry `compound:{main?, overlay?, audio?, elements?}` with the same layout as the bundle itself (plus `elements` with a per-element `track`, as in the `compound` op); asset keys refer to the bundle's `assets`. `duration` may be omitted (= content length). Overlay tracks holding a compound are created unmuted.

**Edit log.** Human edits anywhere under the root timeline, inside compound clips included, are logged with `sceneId` and `path`. Every element is logged, also the user's own; `agentMade` says whether the item was made by an agent. Opening another scene is not logged. In the edit summary, only edits of agent-made items count towards a rule candidate and its typical values (when there are any), and one action (one timestamp, such as a bulk delete) counts once. Grouping or ungrouping moves an element to another scene with the same id and is logged as one `sceneId` change: its local times, trims, and track are remapped by the move and are not logged, and the compound clip a group creates (or an ungroup removes) is not logged as an add or delete. If the element's position on the root timeline changed in the same edit, `startTime`/`duration` lines report it in root seconds. A compound clip's `trimEnd` follows its content length and is not logged. Agent drafts (inside compounds too) and their Undo/Redo are not logged. An edit is logged about 0.8 s after it, and a drag once it ends; switching projects or leaving the page logs what is done at once, also while a drag is under way. A drag not yet released when the page is left is not an edit: it is not saved either, and a phone cancels it when the browser goes to the background.


## Local scrub proxies

Optional FFmpeg and its accompanying ffprobe create disposable 540p all-intra video under `BOPENCUT_DATA/proxies`. Keep this derived directory out of project copies and external project-writing scripts. Assets keep their original IDs and files. Agent captures and exports always use originals. `BOPENCUT_PROXY_LIMIT_BYTES` and `BOPENCUT_PROXY_FREE_BYTES` override the default cache budget and free-space reserve. With `BOPENCUT_PROXIES=manual`, opening a project starts no tool: existing proxies are used, and new ones are made only after the person turns them on in the project settings. Preparation stops when FFmpeg is not found, its check fails or takes over a minute, or it fails on three videos in a row. The settings show the reason. It is tried again when a project is opened, with the Retry button, or when the setting is changed, not on its own.
