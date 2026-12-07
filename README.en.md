[Read in Indonesian](README.md)

<p align="center"><img src="apps/web/public/open-graph/default.jpg" alt="bopcut" width="600"></p>

# bopcut — one timeline for you and your agent

**bopcut** is a web video editor where **you and an agent edit the same timeline**. The agent reads your sources and drafts the video you ask for. You move, trim, and arrange clips in an interface like CapCut, then ask the agent to refine the parts you point out. You can undo every agent change, and your edits are preserved.

It used to be called **bopencut**. The `BOPENCUT_*` settings and a few internal folder names still use that name, and the old repository address redirects here.

> bopcut is a fork of **OpenCut (classic)** by the [OpenCut](https://github.com/opencut-app/opencut-classic) team under the MIT license (see [`LICENSE`](LICENSE)). The underlying editor is entirely their work. The original OpenCut README is at [`docs/opencut-original-readme.md`](docs/opencut-original-readme.md).

## What you can do

**Work with an agent**
- **The agent can edit the timeline.** It sends per-item additions, updates, and deletions. The editor applies them in about two seconds as **one Undo step** and selects the affected items.
- **The agent can read the timeline.** Each change is written to the workspace as JSON, including tracks, items, times, positions, and notes.
- **Keep your changes during rewrites.** An agent draft can preserve the fields you edited on its clips, including caption corrections, color, and placement. Release them from the clip menu when you want the agent to change them again.
- **Two-way notes.** Leave a note on a range or an item, or draw a box on the preview. The agent can read, reply to, and resolve it.
- **Frame images.** The agent can request an image of a frame at any time.
- **Teach the agent your preferences.** Your changes to agent-created items are logged and summarized into suggested editing preferences.
- **Project modes.** A project can say what it is for: **Editing** (existing footage made watchable, fast output) or **Creating** (start from a script, the agent drafts the visuals). The agent works toward the mode you choose. [Work modes](AGENT.md#work-modes)

**Tools for the agent (CLI and MCP)**
- **Connect an MCP client.** The editor server answers MCP at `/api/mcp` for apps on the same computer: list projects, read transcripts, plan dead-air cuts, send drafts that the editor applies as one Undo step, make narration, look at frames, and export the video. [MCP server](AGENT.md#mcp-server)
- **Review a range.** Read saved words with `transcript-view`, preview a voice-over replacement with `narration-plan`, or use `view` to make a PNG with frames, audio peaks, words, and clip edges. The editor can stay closed. [Agent CLI](AGENT.md#agent-cli)
- **Cut dead air and filler sounds.** `silence-plan` proposes frame-exact cuts for pauses and sounds like "umm" from the stored words, never through speech without words, ready to apply as one Undo step. [Agent CLI](AGENT.md#agent-cli)
- **Review a finished export.** The agent can check the actual file and saved timeline, with time-stamped findings and filmstrips as evidence. [Agent CLI](AGENT.md#agent-cli)
- **Draft narration with your own voice tool.** Point `BOPENCUT_TTS` at any text-to-speech command, and `voice` saves each line as a WAV with word timings, ready for the timeline, word cuts, and captions. No voice engine is bundled. [Agent CLI](AGENT.md#agent-cli)
- **Word timings for recorded takes.** When the server has a speech-to-text key (`GROQ_API_KEY` or `BOPENCUT_GROQ_KEY_FILE`), every take recorded in the editor gets word timings in the background, with the take's script lines as a spelling hint. Clip edges then snap to word edges, a cut inside a word warns, and the agent's transcript tools can read the take. The take's audio is sent to that service; the key stays on the server. [Words for recorded takes](AGENT.md#words-for-recorded-takes)
- **Find moments in long footage.** `footage-index.ts` shortlists the parts worth a look from scene changes, loudness, and words, including moments with no words. [Long footage](AGENT.md#finding-moments-in-long-footage)

**Material from outside**
- **Fetch a video segment from a link.** Give a link and start and end times, such as a 20-second segment from a three-hour stream. yt-dlp fetches just that segment with frame-accurate cuts. Use an agent draft, the CLI, or the link button in the Assets panel.
- **Find sound effects by name.** Search your own sound folders and Myinstants without an account. Use the Library tab in the Sounds panel, or put `sfx: "vine boom"` in an agent draft. Downloaded sounds become part of your library.
- **Find music by title.** Search your own music folders or fetch just the audio online through yt-dlp. Loudness is normalized on download. The agent can also duck music under speech with adjustable volume keyframes.
- **Drag images from web pages.** Drop images from Google Images or another page into Assets or the timeline, as in Photopea, or paste an image link.

**Style and motion**
- **Styled captions.** Use one element per phrase with per-word timing, double outlines, a glow or shadow, highlights for important words and the current word, and word-by-word fade or pop. Save your styles as presets.
- **Transitions between clips.** Flash, dip to black or another color, crossfade, and slide left. Each is made of ordinary parts that you can still edit, and it moves with its clip. [Transitions](AGENT.md#transitions)
- **In and out animations.** Per-clip presets in the Animation tab: fade, pop, impact, blur, and typewriter in; fade, fall, and dissolve out. The clip's own keyframes stay as they are. [Animation presets](AGENT.md#animation-presets)
- **Camera shake.** Add anything from a subtle handheld shake to a damped jolt over your existing position and zoom, with keyframeable intensity.
- Motion graphics include icons from Iconify, lines, arrows and paths with a draw effect, and object groups.
- GLB/glTF 3D models render frame by frame.

**Editor**
- **Record voice-over.** Use the timeline microphone or Shift+R, then record at the playhead and choose between takes.
- Projects and media are saved **in folders on disk**, so any browser on the same laptop can open them.
- **Compound clips.** Many layers become one clip; double-click it to edit inside. [Compound clips](AGENT.md#compound-clips)
- **One tab edits at a time.** When the same project is being edited in another tab, window, or device, a new tab offers **Edit here**: the work done there is saved first, then you continue in this tab.
- Set the preview to Full, ½, or ¼ resolution. Exports always use full resolution.
- **Smoother scrubbing.** Project settings include **Smooth scrubbing (light copies)**. Optional FFmpeg prepares local 540p copies for pointer scrubbing; paused preview, playback, and export use the original media. The derived cache can be cleared from settings.
- Dropped GIFs automatically become animated video.

## Still experimental

- **Phone layout.** The editor opens in a phone browser, but it is still rough.
- **Live sync between tabs.** With `BOPENCUT_LIVE_SYNC=1`, each tab shows the other tabs' changes. [Live sync](AGENT.md#live-sync-between-tabs-experimental)

## Running

Install [Bun](https://bun.sh). Put `ffmpeg` on your PATH for GIF-to-video conversion. Install [yt-dlp](https://github.com/yt-dlp/yt-dlp) to fetch clips from links. See `AGENT.md` for its configuration. No account, database, or Docker is required.

If `apps/web/.env.local` is missing, copy `apps/web/.env.example` to that path for the local production build. From the repository, run `bun --no-env-file script/start-local.mjs`. On Windows you can also run `script\start-local.cmd`. The launcher checks for a clean fast-forward to `origin/main` when the editor port is free. It builds and starts the candidate before advancing the checkout. If an update fails, it starts the build for the current commit. Add `--no-update` or set `BOPENCUT_AUTO_UPDATE=0` to pin the current version. Pass `--port=3100` to use another loopback port.

In a fresh Windows checkout, the first start puts about 1.7 GB of files under `.git/bopencut-local`, including about 1.4 GB for dependencies and 120 MB for the standalone build.

The launcher runs one editor per checkout and keeps the current build and the previous working build. It records update outcomes in `.bopencut-updates.jsonl` beside the data folder and warns about project migrations, since migrated projects may require the newer editor on other machines.

For development without the auto-updater:

```
bun install
cd apps/web && bunx next dev --turbopack -H 127.0.0.1 -p 3000
```

Open `http://127.0.0.1:3000`.

Use the **EN / ID** button in the header to choose English or Bahasa Indonesia. The app remembers your choice in that browser.

## Where data is stored

| Data | Default location | Override in `apps/web/.env.local` |
| --- | --- | --- |
| Projects and media | `<repo>/workspace/projects/` | `BOPENCUT_DATA` |
| Choices from the home page's Accounts tab | `<repo>/workspace/accounts.json` | `BOPENCUT_DATA` |
| Archived projects (hidden from the list; their files stay) | `<repo>/workspace/archived-projects.json` | `BOPENCUT_DATA` |
| Agent workspace (sync files, drafts, frames, edit logs) | `<repo>/workspace/` | `AGENT_WORKSPACE` |
| Asset root the agent may read | Same as `AGENT_WORKSPACE` | `AGENT_FILES_ROOT` |

`BOPENCUT_DATA` points to the parent of `projects/`. Git ignores `workspace/`. If you use another folder, keep it out of Git as well. When the home page loads, it copies old browser projects and their media to disk before you open a project. The browser copies stay intact.

## Using bopcut with a local agent

Run bopcut, open your coding agent in the repository, and ask it to **"read `AGENTS.md`, then help me make a video from these sources."** Share links, articles, documents, or a footage folder. A script is optional. The agent summarizes what it understood, asks what to make, and uses the shared timeline to draft, check, and export your video.

## Documentation

- [GOAL.md](GOAL.md) covers the goals, workflow, and stages.
- [AGENT.md](AGENT.md) describes the workspace protocol for bundles, drafts, notes, frames, and preferences.
- [AGENTS.md](AGENTS.md) is the entry point for agents and includes rules for code changes.
- [docs/glossary-id.md](docs/glossary-id.md) is the glossary of Indonesian UI terms.
- [CONTRIBUTING](.github/CONTRIBUTING.md) and [SECURITY](.github/SECURITY.md) cover contribution rules and how to report a vulnerability.

## License

MIT, as with OpenCut. See [`LICENSE`](LICENSE).
