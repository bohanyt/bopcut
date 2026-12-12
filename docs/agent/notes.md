# Agent guide: Notes, frames and live sync

Part of the [bopcut agent guide](../../AGENT.md): what the person points at, timeline notes, frames, evidence shots and tab sync.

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

## Notes and frames

Ruler bookmarks also serve as notes: press the bookmark button at the playhead (select an element first to associate it), then double-click the marker to enter text, duration, color, resolve, or delete it. Agent markers are orange; resolved markers are gray.

**Ask the agent to check** in the timeline's right-click menu adds such a note. On a clip it spans the clip and lists it in `elementIds`; on the ruler or an empty part of a track it marks that frame. The note text starts as "Please check this part." (or the editor language's version) and opens selected, so the person can type what to check instead. A note already at that frame is opened unchanged. Treat these as requests for a critique: look at frames across the note's span, then reply in the note or fix it in a draft. Snapshot `notes` contain `{id,text,start,end?,elementIds,replies,author,resolved,review?,createdAt,outdated?}`; times are in seconds. `outdated` lists why an open note may no longer apply: `elementsGone` (a clip in `elementIds` was removed or replaced), `newerMedia` (a clip under the note plays media made after the note, such as a new recording) and `emptySpan` (nothing plays there any more). The editor shows such notes faded with the reason. An outdated note is not a request: ask the person, or resolve it, before acting on it. Old bookmarks without text are excluded from the notes list.

Choose **Point at an area** in the preview toolbar or an open note, draw on the paused image, enter text, and save. Escape cancels the draft. The corner handles can be dragged or adjusted with the arrow keys. A note's box appears when its marker is open or hovered. The saved `box:{x,y,width,height}` uses fractions of the canvas measured from its top-left corner, so preview zoom, pan, and canvas resizing do not change it. Older builds can open the timeline. A save from an older build that strips unknown bookmark fields can remove the box.

Starting playback, seeking, changing scenes, or starting a voice-over cancels an unsaved area. Timeline shortcuts are suspended during area editing. The form sits below the picture, and Enter confirms.

Notes inside reachable compound scenes carry `sceneId` even when they have no box. Their times are relative to the content scene.

Area notes also carry `sceneId` and `elements:[{id,name,type}]`. This list is separate from manually associated `elementIds`. It omits hidden tracks, hidden elements, and zero-opacity elements. A track's audio mute setting has no effect on its visual candidates. Overlap uses transformed element bounds and sampled coverage of the active mask, including feather. The list describes candidates under the box, including covered candidates behind the topmost one.

Add `{op:"note", text, start, end?, match?:[{agentId}|{id}]}`, `{op:"resolve-note", id, sceneId?}`, `{op:"reply-note", id, text, sceneId?}`, or `{op:"delete-note", id, sceneId?}` to draft `ops`. `delete-note` removes only a note the agent wrote that the person has not replied to (and not changed since `basedOn`); the person's notes and answered notes stay. Replies and resolutions search reachable scenes, including compound contents. Include the note's `sceneId` when its ID is shared by copies. With `basedOn`, the owning scene's note is checked for changes. The result includes the note ID and status per operation in `draft-result.json`, and the whole draft remains one Undo. Because bookmarks use one position per frame, additions at an existing position are rejected and reported.

**Stage an edit you are unsure of for review.** Add `review: true` to the `note` op, as the last op of the draft that made the edit, for example a tight restart cut, a B-roll choice or a splice a check flagged. Say in the text what you changed and why you are unsure. Name the clips with `match`: a review without `match` holds every clip across its span, or, without `end`, the clips on both sides of its frame. The note has `review:"open"` until the person answers it. Until then, no agent draft or `apply_ops` may change, move, trim, cut into or remove the clips it holds (`force` does not help), nor change, resolve or delete the note: the op fails with `it is staged for the person's review (note ID) until they Keep or Reject it`. A cut earlier on the timeline may still move a held clip, together with its note. You may reply to the note. The person answers in the notes list or in the note's popover. They can play the note from 1.5 seconds before it, then press **Keep** or **Reject**. When they keep the edit, the note is resolved with `review:"kept"`. When they reject it, it stays open with `review:"rejected"`: undo that edit in your next draft, then resolve the note. The notes prompt the person copies from the Brief counts these rejected reviews (also from inside a compound clip) and asks you to undo them, not to treat them as requests, even when they have no notes of their own open. Until you resolve it, the person cannot resolve or delete the note; they can only change their mind with **Keep it after all**, which resolves it with `review:"kept"`.

Write `frames-request.json`: `{rev:"capture-1", times:[0,1,2], width:960}`. `rev` may contain only letters, digits, `_`, or `-`; times must be within the timeline. `width` is optional (default 960, maximum 4096). Frames are rendered at the project's resolution, then resized with their aspect ratio preserved. The saved frame may be narrower than requested if its height would exceed the device limit. Frames show the root timeline (see *Compound clips for agents*) with compound clips rendered from their content, also while the human has a compound open. The active editor processes requests when no edit is unfinished (a field being typed in, a drag). A request that arrives during one waits up to about 10 seconds for it to end (stage `waiting for an edit in the editor to finish`) and then shows the finished edit. If the edit is still unfinished after that, the frames are drawn from the saved project without it, and the result carries `editInProgress: true` and a `warning`: ask again later before judging that edit. `frames-result.json` contains `{rev,files:["frames/capture-1/0.jpg",...],projectId}` after all frames are saved. The pictures appear in `frames/<rev>/` together with that result; a cancelled or failed request leaves none behind (they wait in `frames/.staging/` until then). Use a new `rev` for each request.

To capture a note, use `{rev:"note-view", noteId:"<id>", sceneId:"<scene id>"}` or `bun run agent frames --note <id> --scene-id <scene id>`. The scene ID is optional when the note ID is unique. The render uses the note's start in its own scene. Area notes return an outlined full frame in `files`, the normalized `box`, and a clean `crop` JPEG path with an edge up to 768 pixels. A note without a box returns the ordinary full frame. Use a note ID in place of times, elements, or a comparison request.

Frames of the current timeline use the root, scene contents, canvas, background, and frame rate held when the request was picked up. Edits and scene switches during the batch do not change these inputs. Closing, switching, or reopening the project before the batch finishes returns an error with `files:[]`. Media removed during rendering are reported in the affected frames' errors.

**Old pictures are removed.** Frame captures (`frames/`), range views (`views/`) and export review pictures (`reviews/`) in the agent workspace are kept within a disk budget, `BOPENCUT_AGENT_OUTPUT_LIMIT_BYTES` (default 2 GB; `0` keeps them all). When a new one is published, the oldest others are removed until the rest fits. The one just published always stays. Look at the pictures you asked for when they arrive, and ask again for old ones.

**Frames of a past state, and before/after pairs.** A frames request can name a timeline state:
- `state` renders that state instead of the timeline now; `compare` also renders a second state at the same times. Each is `{syncedAt:"<a snapshot's syncedAt>"}` (the timeline as that snapshot showed it) or `{draft:"<rev>", side:"before"|"after"}` (just before or just after a draft applied).
- Example: `{rev:"check-1", times:[2.5], compare:{draft:"d-7", side:"before"}}` gives `files` (now) and `compare` (before the draft): `frames/check-1/2.5.jpg` and `frames/check-1/2.5-compare.jpg`.
- A past state renders with the canvas, background and frame rate it had. If media it shows (on visible tracks of its root timeline and in the visible compound clips there; sounds and hidden content do not count) were removed since, the request is refused with their names, and a frame whose media are removed during the batch is listed in `errors` (a frame without them would look right but is not). Add `projectId` to keep another project from answering: with it, only that project answers (an error if the state is not its own). Without it, a request that names only another project's snapshots or drafts is left for that project.
- At most 64 frames per request (times, doubled with `compare`). A time a state cannot show (outside its timeline, or an empty timeline) is listed in `errors:[{time, variant?, error}]`; the other frames are still rendered.
- The editor remembers the states of its last 64 snapshots and the last 16 drafts of each project in this session (without decoded audio). An unknown or malformed state refuses the request: `frames-result.json` gets `{rev, files:[], error}`. Each rev is answered once, also if an older rev is written again.
- An invalid `times` list or `width` also receives `{rev, files:[], error}` when `rev` is usable. Requests without a usable `rev` are ignored.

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

## Live sync between tabs (experimental)

With `BOPENCUT_LIVE_SYNC=1`, every editor tab of a project shows the other tabs' timeline changes about a second after they are saved. Each tab's save says which event it was based on, and the server merges it. Changes to different clips, or to different fields of one clip, all stay; when two tabs change the same field, the first save wins and the other tab shows that value. The project's name and settings are merged too: a save changes only the ones its tab changed, so a tab that has not seen another tab's rename or settings change does not put the old value back (when both tabs change the same one, the later save wins). After its next save, such a tab shows the stored name and settings without a reload, unless it changed them itself in the meantime. A whole-project save from elsewhere (a tab without sync, a bundle import) makes every tab load the timeline again.

- Ops (`apps/web/src/sync/ops.ts`) are small changes that carry the value they replace, for example `element.set startTime from 12.4 to 13.0`. The server keeps them per project, numbered, in `projects/<id>/ops.jsonl`.
- `GET /api/sync/<projectId>/head` answers `{seq, enabled}`; `seq` is 0 when live sync is off. `GET /api/sync/<projectId>/events?after=N` streams the events after N as server-sent events. `POST /api/sync/<projectId>/ops` with `{tab, ops, actor?: "agent", force?}` applies ops and answers `{seq, refused}`; a refused op comes with the stored value it would have replaced. With live sync off it answers 409 and changes nothing. With `actor: "agent"`, the person's edits on agent-made clips are kept as in drafts.
- Agents can use the same ops over MCP (`read_timeline`, `apply_ops` and `read_changes`) or the CLI:
  - `bun run agent read-timeline --project-id ID [--scene-id ID] [--track-ids A,B] [--element-ids A,B]`;
  - `bun run agent apply-ops --project-id ID --file ops.json [--force]` (a JSON list of ops, or `{ops}`);
  - `bun run agent read-changes --project-id ID --after SEQ`.
  - The answers are the same as over MCP.
- **Undo takes back your own changes only.** Once another tab's change has come in, Undo and Redo apply just that step's own ops (`invertOps`), checked against the timeline as it is now. A change another tab made to the same field since stays, and the editor says so. A step's changes to the media bin are taken back as well: a removed media item comes back to the bin with its clips (and a file delete still waiting for the save is not sent), and media its step imported leaves the bin again if no clip uses it. Without changes from other tabs, Undo works as before.
