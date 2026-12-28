[Read in Indonesian](setup-id.md) · [Back to the README](../README.en.md)

# Installing, updating and settings

## Windows: one line or a double-click

Open **PowerShell** (search for it in the Start menu), paste this line, and press Enter:

```
irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/install.ps1 | iex
```

Or download [install-bopcut.cmd](https://github.com/bohanyt/bopcut/releases/download/installer-windows/install-bopcut.cmd) and double-click it. Windows shows "Windows protected your PC" for a downloaded script: choose **More info**, then **Run anyway**.

Either way, the installer:
- downloads its own copies of Git, Bun and Node.js if your computer lacks them (Node.js also when its version is below 20.9), plus ffmpeg and yt-dlp, which only some features need. Nothing is installed into Windows, and no administrator permission is asked for.
- downloads bopcut into a `bopcut` folder in your user folder.
- puts a **bopcut** shortcut on the desktop and in the Start menu.
- starts bopcut and opens it in your browser.

All of it is a download of about 300 MB, the editor itself included, and takes about 400 MB of disk. It first checks there is room (up to about 1.3 GB free while it works), checks every tool it downloads against the checksum its makers publish, and gives up with a message on a connection that stalls for a minute instead of hanging. Do not click inside the window while it works: on Windows 10 a click pauses it until you press Enter. After that, double-click the **bopcut** shortcut. bopcut opens in your browser and updates itself each time it starts.

### The icon near the clock

While bopcut runs, its icon is at the bottom right, near the clock. Windows 11 often keeps new icons behind the **^** arrow; drag it out to keep it in view (Windows' own settings list it as Windows PowerShell).
- **Click it** to open bopcut in your browser again. So does double-clicking the shortcut.
- **Right-click it** for **Open bopcut**, **Show log** and **Stop bopcut**.
- Closing the browser tab does not stop bopcut, so an AI can go on working. Signing out or shutting down stops it.
- A notification says when a start takes longer, and when one fails: click it to see why.

The icon is a short script you can read, [`tray.ps1`](../script/tray.ps1). If your computer does not allow such scripts, bopcut opens a window instead: keep that one open while you edit, and close it to stop. Want that window anyway, to see what bopcut says? Run `script\bopcut.cmd --console`.

Did the first start stop with an error, such as "Editor build failed"? Run the installer again: it gets the newest version ready to run, and keeps your settings.

Your projects are saved in `bopcut\workspace`.

To remove bopcut, open Windows **Settings > Apps**, find bopcut and choose **Uninstall**. That works without internet. Or paste this line into PowerShell, or download [uninstall-bopcut.cmd](https://github.com/bohanyt/bopcut/releases/download/installer-windows/uninstall-bopcut.cmd) and double-click it:

```
irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/uninstall.ps1 | iex
```

The uninstaller:
- stops bopcut where it still runs, with its icon;
- removes the `bopcut` folder, the downloaded tools in `%LOCALAPPDATA%\bopcut`, the shortcuts, the line in Settings > Apps, bopcut's temporary files, and Bun's download cache when bopcut downloaded Bun;
- shows what it will remove and stop, how big it is and how many projects you have, then waits for your answer. Your projects are kept unless you choose to remove them too: they move to `Documents\bopcut-workspace` (to your user folder when OneDrive copies Documents to the cloud, or next to the `bopcut` folder when Documents is on another drive).

bopcut's data in your browser (at `127.0.0.1:3000`) is not removed. Delete it yourself in the browser's site settings.

## By hand (Windows, macOS, Linux)

You need:
- [Bun](https://bun.sh).
- `ffmpeg` on your PATH (optional): for turning GIFs into video, opening HEIC photos (7.1 or newer), and smoother scrubbing.
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) (optional): for fetching video segments and music from links. Its [configuration](agent/media.md#media-from-links-sections-not-whole-videos) is in the agent guide.

No account, database, or Docker is required.

The steps:

1. Get the code with `git clone https://github.com/bohanyt/bopcut`, then enter its folder.
2. Copy `apps/web/.env.example` to `apps/web/.env.local`.
3. Run `bun --no-env-file script/start-local.mjs`. On Windows you can also run `script\start-local.cmd`.
4. Open `http://127.0.0.1:3000`.

The first start takes longer, because dependencies are installed and the editor is built first.

## Automatic updates

The launcher (`start-local`) keeps the editor up to date:
- When it starts, it checks `origin/main` for a newer version. It does this only when the editor port is free and the checkout is clean.
- **A copy that downloads its editors** opens the version it has at once. It downloads a newer one while you edit, and uses it the next time you start bopcut. `--update-now` waits for the newest version instead.
- **A copy that builds its own editor** builds the new version first and then opens it.
- A new version is started before the checkout advances. If it does not start, bopcut runs the current one, and tries again only with a later version.
- **Go back after a bad update** with `--previous`. It opens the version before the last update, with all your projects, and bopcut stays on it until a later version comes out. The Windows installer adds a shortcut for this to the Start menu: **bopcut (previous version)**. Projects that the newer version saved in a newer way open again after the next update. `--update-now` takes the newest version again.
- A copy made by the Windows installer downloads the editor ready to run (about 35 MB). Every version of `main` that passes its checks is [published](https://github.com/bohanyt/bopcut/releases/tag/editor-builds) for Windows, macOS (Apple silicon) and Linux. In a copy you made by hand, `git config bopcut.prebuilt true` turns this on and `false` turns it off. A copy with local changes, or with a value of its own in `.env.local` for a `NEXT_PUBLIC_` name that `.env.example` lists, builds its own, and says so when it starts.
- Turn this off with `--no-update` or `BOPENCUT_AUTO_UPDATE=0`.
- The editor's server runs under Node 20.9 or later when one is on PATH, because on Windows Bun cannot load its pages. Without Node, or when the server fails to start under Node, Bun runs it. `BOPENCUT_SERVER_RUNTIME=bun` keeps it on Bun; set it in the shell environment, not in a `.env` file.
- Choose another port with `--port=3100`.
- Add `--open` to show the editor in your browser once it runs. On Windows, `--tray` does the same without a window: it leaves an icon near the clock and writes what it says to `.git\bopencut-local\bopcut.log`. That is what `script\bopcut.cmd` and the shortcut do; `--console` keeps the window.
- The launcher runs one editor per checkout, and keeps the current build and the previous working build.
- A copy that builds its own editor needs about 1.7 GB under `.git/bopencut-local` (about 1.4 GB of dependencies and 110 MB for the build), and several minutes for the first start. Once a copy downloads its editors instead, it clears those dependencies by itself, a minute after the editor opens.
- It records update outcomes in `.bopencut-updates.jsonl` beside the data folder.
- When an update saves projects in a newer way, the launcher says so once: update bopcut on your other computers too, before you open those projects there.

For development without the automatic updates:

```
bun install
cd apps/web && bunx next dev --turbopack -H 127.0.0.1 -p 3000
```

## Where data is stored

| Data | Default location | Override in `apps/web/.env.local` |
| --- | --- | --- |
| Projects and media | `<repo>/workspace/projects/` | `BOPENCUT_DATA` |
| Choices from the home page's Setup tab | `<repo>/workspace/accounts.json` | `BOPENCUT_DATA` |
| Archived projects (hidden from the list; their files stay) | `<repo>/workspace/archived-projects.json` | `BOPENCUT_DATA` |
| Agent workspace (sync files, drafts, frames, edit logs) | `<repo>/workspace/` | `AGENT_WORKSPACE` |
| Asset root the agent may read | Same as `AGENT_WORKSPACE` | `AGENT_FILES_ROOT` |

- `BOPENCUT_DATA` points to the parent of `projects/`.
- Git ignores `workspace/`. If you use another folder, keep it out of Git as well.
- Disk space is capped for files bopcut can make again. Scrubbing copies get 8 GB (`BOPENCUT_PROXY_LIMIT_BYTES`). Pictures made for the agent get 2 GB (`BOPENCUT_AGENT_OUTPUT_LIMIT_BYTES`): frame captures, range views and review pictures. The oldest files go first, and the copies an open project uses last. Projects, media and exports are never removed.
- Old projects still saved in the browser, with their media, are copied to disk when the home page loads its project list. The browser copies stay intact.

## Optional services

- **Word timings for recorded voice.** When there is a speech-to-text key (of Groq, OpenRouter or Google, pasted in the home page's Setup tab, or `GROQ_API_KEY` on the server), every recorded take gets word timings in the background. Clip edges then snap to word edges, and a cut inside a word warns. The take's audio is sent to that service; the key stays on the server. Names, game terms and slang are written once under **Glossary** in the Captions panel (`bu di -> Budi`), then used as a spelling hint and to fix misheard words in new words and captions. A `*` in front (`*gokil`) makes a word an emphasis word that captions made or imported here highlight. **Fix captions on the timeline** applies its fixes and emphasis words to the text already there at once (one Undo). With that key, **Make captions** in the Captions panel uses the same service (Indonesian included), and each caption word keeps its own time. When every clip heard already has its words, it builds the captions from those words and transcribes nothing again. Without a key, takes recorded from the **Script** panel still get captions from the script's text, with the time of each word guessed from the sound. [Details](agent/audio.md#words-for-recorded-takes)
- **Narration from text.** Paste a Google or OpenRouter key in the Setup tab (the same one that does captions; Google has a free one). Then type in the **Voice** tab of the sounds panel, pick a voice and say how it should sound, or right-click a text on the timeline and choose **Read aloud**. It speaks Indonesian too, and each voice comes with its word timings. The text goes to that service; with a free key, Google may use it to improve its products. To use a voice tool of your own instead, point `BOPENCUT_TTS` at its command. [Details](agent/cli.md#agent-cli)
- **Replace the voice and the edit follows.** Edit with a temporary voice, then record the real one later. Right-click your new recording on the timeline and choose **Sound > Use as new voice**, or ask your agent. The recording goes where the old voice was, and clips, keyframes, captions, sound effects and notes go to the same words in the new voice, in one Undo. The parts that are said differently are listed above the timeline, so you only check those. Both voices need word timings; takes read from the **Script** panel get by without a speech-to-text service, as the script has their words. Once every line of it is recorded, the editor offers this itself: **Follow the recording**. [Details](agent/audio.md#a-new-voice-for-a-finished-edit)
- **Voice apart from music or game sound.** It works with nothing installed when the recording has captions, and leaves some music under the voice. For a cleaner voice, point `BOPENCUT_SEPARATE` at a separation tool you install. A recording, or a range of it, becomes a voice file and a background file that line up with the original. In the editor, right-click a clip and choose **AI > Separate voice**: both parts come into Media and onto new tracks under the clip, the clip is muted, and one Undo takes it back. No model is bundled. [Details](agent/audio.md#voice-isolation)
- **Less noise.** Right-click a clip and choose **Sound > Reduce noise**: FFmpeg takes out steady hiss and hum, with nothing to install. Point `BOPENCUT_DENOISE_AI` at a voice model you install, such as DeepFilterNet, and **AI (voice)** also takes out noise that changes, such as keyboard clicks or traffic. [Details](agent/audio.md#noise-reduction)
- **Subject cutout.** Point `BOPENCUT_CUTOUT` at a matting tool you install. A video, or a range of it, becomes a WebM with a transparent background that lines up with the original, and a picture becomes a transparent PNG. On a track above the original clip, text placed between the two shows behind the person. In the editor, right-click a video clip or a picture and choose **AI > Cut out subject**: the cutout comes into Media and onto a new track right above the clip, and one Undo takes it back. No model is bundled. [Details](agent/visuals.md#subject-cutout)
- **Upscaling.** Point `BOPENCUT_UPSCALE` at an upscaling tool you install. A low-resolution video, a range of it, or a picture becomes 2 or 4 times as large, so an old recording, a meme or a screenshot stays sharp in a 1080p or 4K export. In the editor, right-click a video or image clip and choose **AI > Upscale**: the clip plays the new file with the same timing, transform and keyframes, and one Undo brings the original back. No model is bundled. [Details](agent/visuals.md#upscaling)
- **Remove a logo, a timestamp or a passer-by.** FFmpeg takes a rectangle (a logo, a timestamp or a channel bug in your own recording) out of a video, a range of it, or a picture. The area is filled from the pixels around it (delogo), blurred, or pixelated. What moves, such as a sliding logo, a face or a number plate, is followed. Someone who walks through a shot whose camera stands still is replaced by the background behind them, read from other moments of the same shot. Nothing to install. In the editor, right-click the clip, choose **Picture > Remove a logo, text or passer-by…** and drag a box over it; the picture shows the result as you draw. Agents use the command `remove-area` or MCP. [Details](agent/visuals.md#removing-a-logo-or-timestamp)
- **3D models from a picture.** Point `BOPENCUT_IMAGE_TO_3D` at an image to 3D tool you install. One picture (a character, a prop, a logo) or a video's frame becomes a GLB model, checked like an imported one. In the editor, right-click a picture clip and choose **AI > Make 3D model**: the clip becomes a 3D clip in the same place and time, ready to turn and keyframe, and one Undo brings the picture back. No model is bundled. [Details](agent/models.md#3d-models-from-a-picture)
- **A skeleton for a 3D model.** Point `BOPENCUT_AUTO_RIG` at an automatic rigging tool you install, such as UniRig. A 3D model without bones (a character from a picture, a scan) becomes one with a skeleton. In the editor, right-click a 3D clip and choose **AI > Add a skeleton**: you can then pose and keyframe its arms, legs and head, and one Undo brings the earlier model back. No model is bundled. [Details](agent/models.md#a-skeleton-for-a-3d-model)
- **Open in Blender.** With Blender on the same computer, right-click a 3D clip and choose **File > Open in Blender**. Change the model there and press Ctrl+S: the clip shows the new model with the same place, time and keyframes. One Undo takes it back. [Details](agent/models.md#editing-a-model-in-blender)
- **Send a scene from Blender.** Install the add-on [`send_to_bopcut.py`](../blender/send_to_bopcut.py) in Blender, open a project in bopcut and press **Send to bopcut**. It arrives as one 3D scene at the playhead: each object its own clip, with Blender's camera and the movement. [Details](agent/models.md#sending-a-scene-from-blender)
- **Agents that work in folders.** Open the bopcut folder in the agent and ask it to read `AGENTS.md`. The commands also work in a copy from the Windows installer, with nothing more to install. [Details](../AGENT.md#running)
- **MCP apps.** The editor server answers MCP at `/api/mcp` for apps on the same computer. [Details](agent/mcp.md#mcp-server)
- **Smoother scrubbing.** The editor's app menu (⚙, top right) has **Smooth scrubbing (light copies)**: FFmpeg prepares local 540p copies for scrubbing; transparent videos get transparent copies when **Allow software encoding** is on. Paused preview, playback, and export use the original media. When it stops, a **Retry** item shows right below it. The derived cache can be cleared from the same menu (*Encoder and copies*).

## Old name

It used to be called **bopencut**. The `BOPENCUT_*` settings and a few internal folder names still use that name, and the old repository address redirects here.
