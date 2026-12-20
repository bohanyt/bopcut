[Read in Indonesian](README.md)

<p align="center"><img src="apps/web/public/open-graph/default.jpg" alt="bopcut" width="600"></p>

# bopcut — one timeline for you and your AI agent

**bopcut** is a video editor in the browser, much like CapCut, that you use **together with an AI agent**. The agent drafts the video, you edit as usual, then the agent tidies the parts you point at. It all happens on one shared timeline.

It is free, runs on your own computer, and needs no account.

> bopcut is a fork of **OpenCut (classic)** by the [OpenCut](https://github.com/opencut-app/opencut-classic) team under the MIT license (see [`LICENSE`](LICENSE)). The underlying editor is entirely their work. The original OpenCut README is at [`docs/opencut-original-readme.md`](docs/opencut-original-readme.md).

## How it works

1. **You bring the material.** Links, articles, documents, or a footage folder. A script is optional.
2. **The agent drafts.** It first asks what kind of video you want, then puts voice, footage, captions, and graphics on the timeline.
3. **You edit.** Move, trim, and arrange, as in any video editor.
4. **The agent tidies.** Point at what is off, and the agent fixes just that part.

Two things always hold: you can undo every agent change, and the agent does not overwrite your edits.

## See it

**Pictures straight from Google.** Search from the Assets panel and Google Images opens in a new tab. Drag a picture from there onto the timeline. The recording shows the editor tab only.

<p align="center"><img src="docs/readme/web-image-drop.gif" alt="A picture searched on Google lands in Assets and on the timeline" width="760"></p>

**Sound effects by name.** Type a name in the Sounds panel. Results come from your own folders, Myinstants and Openverse, and one click puts the sound on the timeline.

<p align="center"><img src="docs/readme/sound-search.gif" alt="Searching a sound effect by name and adding it to the timeline" width="760"></p>

**3D models.** A GLB or glTF model sits on the timeline like any clip and moves with keyframes. Here an agent adds one as a single Undo step.

<p align="center"><img src="docs/readme/3d-model.gif" alt="A 3D model added by an agent draft, rotating in the preview" width="760"></p>

**Edit from a chat.** Connect a chat app over MCP, say what you want, and the changes land on your timeline. The recording shows the editor while a connected app adds a title, an icon, and a sound.

<p align="center"><img src="docs/readme/mcp-chat.gif" alt="A connected app adds a title, an icon, and a sound to the timeline" width="760"></p>

## What you can do

**Edit with an agent**
- The agent drafts from your material, and its changes show up in the editor within a few seconds as one Undo step.
- The parts of a clip you edited are kept when the agent rewrites. To let the agent change them again, allow it from the clip menu.
- If the agent worked while you had the project closed, one line says so when you open it again: play the changes, or see them clip by clip.
- **Earlier versions** in the project menu: the timeline is kept before each agent draft and when you export, and you can save your own. Restoring one is a single Undo step. The files are small, as media are not copied.
- Leave a note on a time range, on a clip, or on a box you draw in the preview. The agent reads it, replies, and marks it done.
- When the agent is unsure of an edit, it marks it **Needs review**. Play it from just before, then **Keep** or **Reject** it in the notes list. Until you answer, no agent changes those clips. A Reject undoes that edit right away and leaves the rest of the draft; one Undo brings it back. Where the editor cannot safely take it apart, it says why and the agent undoes it later; until then, **Keep it after all** withdraws the Reject.
- The agent can look at frames of the video, so it checks its own work before reporting.
- The agent can also cut dead air, find moments in long footage, and check the exported file.
- Your edits to the agent's work are logged, then summarized into suggested preferences for the next video.
- **Packs** can be shared with other creators: one folder of agent skills, text presets, templates, fonts and sounds. Put it in `workspace/packs/` and it is ready to use. Nothing in a pack runs as code. The [format](AGENT.md#packs-shared-skills-presets-fonts-and-sounds) is in AGENT.md.
- A project says what it is for, so the agent knows what comes first. **Editing**: footage you already have, cut into finished videos fast. **Creating**: a video that starts from a script, with visuals the agent builds and you then edit. **Generating**: video made by generation models from a script. You can already see it in the list, marked coming soon, because its tools are not built yet.

**Material by name**
- **A video segment from a link.** Give a link and start and end times, such as 20 seconds from a three-hour stream. Only that segment is downloaded. Use the link button in the Assets panel (several ranges at once, with the video's title and thumbnail, put in order on the timeline if you like), or ask the agent. The agent can also search YouTube by keyword to find the link.
- **A part of a long recording.** Double-click a video or audio file in Media (or pick **Choose a part** in its right-click menu) to play it in the preview area. Mark **In** and **Out** (the I and O keys, as on the timeline), then **Add part**: only that part goes on the timeline. The + on a recording of five minutes or more opens this step first; **Add all** still adds the whole file.
- **Find moments.** Right-click a recording with words (**Get words**) in Media and pick **Find moments**: what was said is listed line by line beside the picture. Search it (other spellings and near misses are found too), click a line to hear it, Shift+click another line to take everything in between, and press Enter: that passage goes to the end of Main, never cutting a word in half. Long quiet stretches show up as well, as many moments have no words. **Ask your AI to find moments** copies a prompt for your AI app: what it finds comes in under **Moments**, where you play, add or reject each one. Its lines are marked in the text too. Shift+Enter keeps a passage there for later.
- **A 3D model from every side.** Double-click a 3D model in Media (or press Enter on it, or pick **View 3D model** in its right-click menu) to see it large in the preview area. Drag to turn it, Shift + drag to move it, scroll to zoom, or let it turn by itself, and play the animations in its file. **Add to timeline** adds it the way you see it: the same side, with the same animation. With models in the project, Media also has a **3D** filter.
- **Sound effects.** Name one. It is searched in your own sound folders, on Myinstants and on Openverse, without an account. From Openverse come only sounds whose licence allows a monetised video, each with its licence. The sound keeps its credit in Media, and when an export finishes, the Export panel lists the credit lines to paste into the video's description. Use the Library tab in the Sounds panel, or ask the agent.
- **Music.** Name the title. It comes from your music folders, an online search or Openverse (with its licence and credit), with loudness evened out. Music can duck under speech automatically.
- **Images.** Drag them straight from Google Images or any web page onto the timeline, or paste a link. The agent can also search freely licensed images on Wikimedia Commons or the lead images of Wikipedia articles, without an account, with each one's license and author for the credit.
- **Voice.** Record on the timeline (Shift+R) and choose the best take.
- **Footage picks.** Ask the agent for footage for a script line or a moment. It looks in your own folders (by file and folder names) or fetches sections and images, then shows a few candidates in the **Candidates** tab, each with why it fits. **Pick** puts one on the timeline at that moment; a later pick swaps it in the same place and keeps how you made it look. **Reject** the ones that do not fit, and the agent reads that before it proposes again. [Details](docs/agent/media.md#footage-candidates)

**Look and motion**
- **Styled captions.** Per-word timing, double outlines, glow or shadow, colors and a size for important words, and a highlight on the word being spoken. A new workspace starts with six styles (Bold, Outline, Box, Keyword, Pop, Title) that can be changed or deleted. Save styles as presets: they show as one-tap chips under the text, as cards in the Text tab that add text in that style, and as **Caption style** tiles in the Captions panel for captions made or imported there. Captions made from the voice follow its clip: move, trim, split or delete the clip and its captions go along, keeping only the words it still plays.
- **Templates.** Ready-made designs under **Text > Templates**: names with a role, a place and date, opening titles, chapters, a quote, one big number, a call to follow and an end card. Add one, double-click its text on the picture to type your own, drag it where you want it, pick your colors. A long text wraps and gets smaller instead of running out of the picture, and the start and end animations keep their length when you make the clip longer or shorter. Your own designs too: right-click the clips, **Save as template…**, and pick the words, pictures (a logo, for example) and colors that can be changed; you can use it in every project, also one with another frame, and download its file to share it or add it on another computer. [Details](docs/agent/compounds.md#templates)
- **Transitions between clips.** Flash, dip to black, crossfade, blur, slides (left, right, up, down), whip, zoom in and out, and spin. Pick it at the cut: click the strip along the top of a transition's block, or the ⇄ button that shows at a cut without one while the pointer is over the track. Each kind is a small tile that plays its handover while hovered; a slider sets the length, and one button puts the same transition at every cut on that track (one Undo step). A picked transition plays once (with sound) from half a second before it to half a second after, then the playhead goes back where it was; pause or move the playhead to stop it there. The Premiere Pro and After Effects styles do not play it.
- **In and out animations** per clip, such as fade, pop, typewriter, text letter by letter or word by word, scramble, and write-on. **While it shows**, a clip can float, rock or pulse, with no keyframes.
- **Properties that move by themselves.** Click the small wave next to a property's name to make it **Sway** to both sides, **Wiggle**, or, when it has keyframes, **Loop** them or land like a **Spring**. Or let it **Follow** another clip: click that clip, then set how much and how much later, so a title moves along with a picture or a wheel turns as the car drives. Position, size, rotation, opacity, volume, effects and masks can all do it. Set how far and how fast, see the whole movement as a small curve there and in the clip's keyframe lanes, and **Turn into keyframes** when you want to change the movement by hand. Select several clips to give them all the same movement at once, each with a wiggle of its own, or to have them follow one clip one after the other, from left to right or back. [Details](docs/agent/drafts.md#draft-reliability)
- **Speed ramps.** Let a clip go from normal to fast to slow motion and back, smoothly. Right-click and choose **Edit > Slow down here** to slow down the moment at the playhead, or pick a ready-made ramp in the **Speed** tab and drag its points on the curve. The sound follows, with its pitch kept or muted during the ramp. Points stay on the same pictures when the clip is cut or moved.
- **Roll, slip and slide.** Fine-tune a cut without changing the length of the video: drag the cut itself between two clips, or pick a tool to show another part of a recording in the same place, or to move a clip while the clips beside it fill in. The frames that meet at the cut show while you drag, and the sound, captions and transitions follow.
- **Line up by sound.** Two cameras, or a camera and a separate microphone, that recorded the same moment: select the clips, right-click, then **Line up by sound**. Their sound is compared on your computer and every recording moves into place as one Undo step. One it is not sure of stays where it is, and you are told why.
- **Multicam.** Select recordings of one moment from several cameras and a microphone, on the timeline or in the Media panel, right-click, then **Create multicam clip**: they are lined up by their sound and become one clip. The picture of every camera plays along by the preview: click one, or press **1** to **9**, where the camera should change. The sound plays on underneath. [Details](docs/agent/compounds.md#multicam-clips)
- **Camera shake**, from a subtle handheld feel to a jolt.
- **Motion blur.** Turn it on in the Transform tab and a clip that moves fast, such as a title flying in, leaves a smooth trail as it would in a camera. The **Shutter angle** sets how long the trail is for the whole project. [Details](docs/agent/visuals.md#motion-blur)
- **Masks.** Show only part of a clip, in the shape of a box, an ellipse, a heart, a star, a dividing line, words, or a shape you draw yourself. They work on videos, pictures, text, stickers and compound clips. Move and resize one right in the preview, and give it keyframes so a title wipes in from the left or a photo opens slowly. A clip can have several: add another shape, cut a hole in the middle, or keep only where they overlap.
- **Green screen.** Take a green, blue or other colored background out of a video or image clip. Select the clip and click **+** on the Green screen effect: the background's color is found in the clip itself. If it is off, click **Pick color** and click the background in the preview. **Show mask** shows which parts go.
- **Outline.** Draw a line around a person cut out of a video, as on a thumbnail, or around text, a graphic, a sticker or a 3D model. Its color, width and softness can be set and keyframed.
- **LUTs and curves.** Put a `.cube` LUT (from your camera, DaVinci Resolve, Premiere, or one you downloaded) on one clip, or on an effect layer above many, at the strength you choose. Curves change how bright and dark the picture is, or its red, green and blue each by itself, with points you drag on a graph.
- **Motion graphics material.** Icons, lines and arrows with a draw effect, shapes that change into another shape (a circle into a star), object groups, 3D models (GLB/glTF, VRM, FBX, OBJ, COLLADA, STL, PLY), Lottie animations (JSON or `.lottie`), drawn again every frame at the size they are shown, so they stay sharp when scaled up, and anime-style hit effects (impact burst, speed lines, sparkles, slash, smoke puff, dust ring, splash) and hand-drawn annotations (circle, arrow, underline, box, brackets) that draw themselves on, drawn in code.
- **3D text.** Turn on **3D text** in the Text tab, or use the 3D text card, and a title becomes solid letters you can turn, with light on their sides. Pick a ready-made look (clean, gold, chrome, toon), use any font including your own, and move each word or letter with keyframes. The words stay editable. [Details](docs/agent/models.md#3d-text)
- **3D scenes.** Select 3D models, videos, pictures and text, right-click and choose **Edit > Put in a 3D scene**: they share one space, with one camera, lights and shadows, and look as before until you move something. Move, turn and scale them right in the preview (a model that stands on the floor slides along it), and look around in a free view without changing the camera. Add more cameras to cut between angles, or pick ready-made lighting (three-point, sunset, neon, night). [Details](docs/agent/models.md#3d-scenes)
- **Hands that hold things.** Pick a 3D character's hand under **Parts** in the 3D tab, then the thing it holds. Animate only that thing: the arm follows by itself in every frame, with both hands if you like, and keyframes let go and take hold again. [Details](docs/agent/models.md#3d-models)
- **Attach clips to each other.** Right-click a clip, choose **Attach to…**, and pick another clip or a new **controller**, an invisible clip that only moves others. From then on they move, turn and scale together, and one set of keyframes drives them all: a card with its picture and text, or a whole layout. **Detach** leaves a clip where you see it. [Details](docs/agent/drafts.md)
- **Follow a point in a video.** Select a text, sticker, picture or shape, choose **Follow a point** (or **Attach to… > A point in a video…**), then click a face, a hand or a thing in the video. The clip stays on it as the video plays and, if you like, grows and turns with it. Where the point is covered the clip waits, the timeline marks that stretch, and **Pick the point again** goes on from there. [Details](docs/agent/visuals.md#following-a-point)

**Editor**
- Projects and media are saved in folders on your computer, not in the browser. Any browser on the same laptop can open them.
- **Several cuts in one project.** A 16:9 video and a 9:16 Short from the same media. Open the frame menu next to the project name (for example **16:9 ▾**), pick **Duplicate as a new scene**, then pick its aspect ratio in the same menu. That menu also holds the scene list (switch, rename, delete), the frame rate, the background and the project mode. To keep a speaker centred in the frame, pick **Follow the face…** in a clip's menu and click the nose. A landscape clip that lands in a vertical frame (or a frame turned vertical) brings a bar below the preview: **Fill the frame**, **Game + facecam** or **Keep bars**, once per recording. The other scenes keep theirs. Agents can also make, edit and export each cut.
- **Gaps on Main close by themselves:** in a new Editing project, deleting or trimming a clip on Main pulls the clips after it back, with their captions and sound. The ripple button on the timeline turns that off. In the Premiere Pro and After Effects styles the gap stays, as it does there.
- **Quick tools.** The top of Properties shows the one-click tools that fit the selected clip: **Tighten pauses**, **Follow the face…**, **Clean voice** and **Make captions…** for speech, **Lower music under speech** and **Fade** for music, **Style** and **Animation** for text, **Follow a point** for anything over a video. The arrow keys move between them.
- **Check before export.** The Export panel checks the timeline as it opens: offline media, gaps on Main, words cut off at an edit, agent edits you have not answered yet, and text outside the frame or (in a tall frame) under an app's buttons. Each finding has **Go there**, and none holds the export back. When it finishes, the panel shows **Your video is ready** with **Play**, **Export again** and **Make another clip**: an empty timeline in the same project, so the recording and its words are already there. **Check the video** looks through the whole finished video for black picture and missing sound, again with **Go there**.
- **Make a cover.** Right-click the preview (or press **⋯** under it) and pick **Make a cover**. A new scene opens with the clean frame at the playhead and two lines of big text to change, in your video's frame or in 16:9. With a [cutout tool](docs/agent/visuals.md#subject-cutout) on the server, the person in it is cut out with a white outline, in front of a blurred background. Export then saves it as a PNG.
- **Save a scene as a picture.** Export on a scene of pictures, text and graphics (a cover, a title card, a quote) offers **Save PNG** and **Copy picture**, in the frame's full size. Tick **Transparent background** to lay it over something else. The video is one press away.
- When the same project is open in two places, only one edits, so the two do not overwrite each other.
- Lower the preview quality (Full / ½ / ¼) to keep it light. Exports always use full resolution.
- Dropped GIFs become video automatically, and an iPhone's HEIC photos become JPEGs.
- **Recordings with several audio tracks** (OBS can keep the microphone, the game, and a call apart): right-click the file in Assets and pick **Audio track**. Its clips play, export, and draw waveforms from that track.
- Available in English and Indonesian (the **EN / ID** button in the header).

How an agent uses all of this is described in [AGENT.md](AGENT.md).

## Getting started

### Windows: one line or a double-click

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

All of it is a download of about 300 MB, the editor itself included, and takes about 400 MB of disk. Do not click inside the window while it works: on Windows 10 a click pauses it until you press Enter. After that, double-click the **bopcut** shortcut. The window that opens is bopcut itself: keep it open while you edit, and close it to stop. bopcut updates itself each time it starts.

Your projects are saved in `bopcut\workspace`.

To remove bopcut, open Windows **Settings > Apps**, find bopcut and choose **Uninstall**. That works without internet. Or paste this line into PowerShell, or download [uninstall-bopcut.cmd](https://github.com/bohanyt/bopcut/releases/download/installer-windows/uninstall-bopcut.cmd) and double-click it:

```
irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/uninstall.ps1 | iex
```

The uninstaller:
- stops bopcut where it still runs;
- removes the `bopcut` folder, the downloaded tools in `%LOCALAPPDATA%\bopcut`, the shortcuts, the line in Settings > Apps, bopcut's temporary files, and Bun's download cache when bopcut downloaded Bun;
- shows what it will remove and stop, how big it is and how many projects you have, then waits for your answer. Your projects are kept unless you choose to remove them too: they move to `Documents\bopcut-workspace` (to your user folder when OneDrive copies Documents to the cloud, or next to the `bopcut` folder when Documents is on another drive).

bopcut's data in your browser (at `127.0.0.1:3000`) is not removed. Delete it yourself in the browser's site settings.

### By hand (Windows, macOS, Linux)

You need:
- [Bun](https://bun.sh).
- `ffmpeg` on your PATH (optional): for turning GIFs into video, opening HEIC photos (7.1 or newer), and smoother scrubbing.
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) (optional): for fetching video segments and music from links. Its [configuration](docs/agent/media.md#media-from-links-sections-not-whole-videos) is in the agent guide.

No account, database, or Docker is required.

The steps:

1. Get the code with `git clone https://github.com/bohanyt/bopcut`, then enter its folder.
2. Copy `apps/web/.env.example` to `apps/web/.env.local`.
3. Run `bun --no-env-file script/start-local.mjs`. On Windows you can also run `script\start-local.cmd`.
4. Open `http://127.0.0.1:3000`.

The first start takes longer, because dependencies are installed and the editor is built first.

### Editing with an agent

Run bopcut, open your coding agent in this repository, and ask it:

> read `AGENTS.md`, then help me make a video from these sources.

Share links, articles, documents, or a footage folder. The agent summarizes what it understood, asks what to make, then drafts, checks its work, and exports the video.

## Still experimental

- **Phone layout.** The editor opens in a phone browser, but it is still rough. While a clip is selected, the timeline's toolbar becomes a strip of its tools: Split, Delete, Speed, the quick tools, then Undo.
- **Live sync between tabs.** With `BOPENCUT_LIVE_SYNC=1`, each tab shows the other tabs' changes. [Details](docs/agent/notes.md#live-sync-between-tabs-experimental)

## Technical details

### Automatic updates

The launcher (`start-local`) keeps the editor up to date:
- When it starts, it checks `origin/main` for a newer version. It does this only when the editor port is free and the checkout is clean.
- It downloads or builds the new version and starts it first, then advances the checkout. If the update fails, it runs the current version.
- A copy made by the Windows installer downloads the editor ready to run (about 35 MB). Every version of `main` that passes its checks is [published](https://github.com/bohanyt/bopcut/releases/tag/editor-builds) for Windows, macOS (Apple silicon) and Linux. In a copy you made by hand, `git config bopcut.prebuilt true` turns this on and `false` turns it off. A copy with local changes, or with a `NEXT_PUBLIC_` value of its own in `.env.local`, builds its own.
- Turn this off with `--no-update` or `BOPENCUT_AUTO_UPDATE=0`.
- The editor's server runs under Node 20.9 or later when one is on PATH, because on Windows Bun cannot load its pages. Without Node, or when the server fails to start under Node, Bun runs it. `BOPENCUT_SERVER_RUNTIME=bun` keeps it on Bun; set it in the shell environment, not in a `.env` file.
- Choose another port with `--port=3100`.
- Add `--open` to show the editor in your browser once it runs. On Windows, `script\bopcut.cmd` does this, and it is what the shortcut starts.
- The launcher runs one editor per checkout, and keeps the current build and the previous working build.
- A copy that builds its own editor needs about 1.7 GB under `.git/bopencut-local` (about 1.4 GB of dependencies and 110 MB for the build), and several minutes for the first start.
- It records update outcomes in `.bopencut-updates.jsonl` beside the data folder.
- When an update changes project migrations, the launcher warns: migrated projects may require the newer editor on other machines.

For development without the automatic updates:

```
bun install
cd apps/web && bunx next dev --turbopack -H 127.0.0.1 -p 3000
```

### Where data is stored

| Data | Default location | Override in `apps/web/.env.local` |
| --- | --- | --- |
| Projects and media | `<repo>/workspace/projects/` | `BOPENCUT_DATA` |
| Choices from the home page's Accounts tab | `<repo>/workspace/accounts.json` | `BOPENCUT_DATA` |
| Archived projects (hidden from the list; their files stay) | `<repo>/workspace/archived-projects.json` | `BOPENCUT_DATA` |
| Agent workspace (sync files, drafts, frames, edit logs) | `<repo>/workspace/` | `AGENT_WORKSPACE` |
| Asset root the agent may read | Same as `AGENT_WORKSPACE` | `AGENT_FILES_ROOT` |

- `BOPENCUT_DATA` points to the parent of `projects/`.
- Git ignores `workspace/`. If you use another folder, keep it out of Git as well.
- Disk space is capped for files bopcut can make again. Scrubbing copies get 8 GB (`BOPENCUT_PROXY_LIMIT_BYTES`). Pictures made for the agent get 2 GB (`BOPENCUT_AGENT_OUTPUT_LIMIT_BYTES`): frame captures, range views and review pictures. The oldest files go first, and the copies an open project uses last. Projects, media and exports are never removed.
- Old projects still saved in the browser, with their media, are copied to disk when the home page loads its project list. The browser copies stay intact.

### Optional services

- **Word timings for recorded voice.** When there is a speech-to-text key (pasted in the home page's Accounts tab, or `GROQ_API_KEY` on the server), every recorded take gets word timings in the background. Clip edges then snap to word edges, and a cut inside a word warns. The take's audio is sent to that service; the key stays on the server. Names, game terms and slang are written once under **Glossary** in the Captions panel (`bu di -> Budi`), then used as a spelling hint and to fix misheard words in new words and captions. A `*` in front (`*gokil`) makes a word an emphasis word that captions made or imported here highlight. **Fix captions on the timeline** applies its fixes and emphasis words to the text already there at once (one Undo). With that key, **Make captions** in the Captions panel uses the same service (Indonesian included), and each caption word keeps its own time. When every clip heard already has its words, it builds the captions from those words and transcribes nothing again. Without a key, takes recorded from the **Script** panel still get captions from the script's text, with the time of each word guessed from the sound. [Details](docs/agent/audio.md#words-for-recorded-takes)
- **Narration with your own voice tool.** Point `BOPENCUT_TTS` at any text-to-speech command. Each line is saved as a WAV with word timings, and text clips on the timeline can be voiced with **Read aloud**. No voice engine is bundled. [Details](docs/agent/cli.md#agent-cli)
- **Replace the voice and the edit follows.** Edit with a temporary voice, then record the real one later. Right-click your new recording on the timeline and choose **Sound > Use as new voice**, or ask your agent. The recording goes where the old voice was, and clips, keyframes, captions, sound effects and notes go to the same words in the new voice, in one Undo. The parts that are said differently are listed above the timeline, so you only check those. Both voices need word timings; takes read from the **Script** panel get by without a speech-to-text service, as the script has their words. Once every line of it is recorded, the editor offers this itself: **Follow the recording**. [Details](docs/agent/audio.md#a-new-voice-for-a-finished-edit)
- **Voice apart from music or game sound.** Point `BOPENCUT_SEPARATE` at a separation tool you install. A recording, or a range of it, becomes a voice file and a background file that line up with the original. In the editor, right-click a clip and choose **AI > Separate voice**: both parts come into Media and onto new tracks under the clip, the clip is muted, and one Undo takes it back. No model is bundled. [Details](docs/agent/audio.md#voice-isolation)
- **Less noise.** Right-click a clip and choose **Sound > Reduce noise**: FFmpeg takes out steady hiss and hum, with nothing to install. Point `BOPENCUT_DENOISE_AI` at a voice model you install, such as DeepFilterNet, and **AI (voice)** also takes out noise that changes, such as keyboard clicks or traffic. [Details](docs/agent/audio.md#noise-reduction)
- **Subject cutout.** Point `BOPENCUT_CUTOUT` at a matting tool you install. A video, or a range of it, becomes a WebM with a transparent background that lines up with the original, and a picture becomes a transparent PNG. On a track above the original clip, text placed between the two shows behind the person. In the editor, right-click a video clip or a picture and choose **AI > Cut out subject**: the cutout comes into Media and onto a new track right above the clip, and one Undo takes it back. No model is bundled. [Details](docs/agent/visuals.md#subject-cutout)
- **Upscaling.** Point `BOPENCUT_UPSCALE` at an upscaling tool you install. A low-resolution video, a range of it, or a picture becomes 2 or 4 times as large, so an old recording, a meme or a screenshot stays sharp in a 1080p or 4K export. In the editor, right-click a video or image clip and choose **AI > Upscale**: the clip plays the new file with the same timing, transform and keyframes, and one Undo brings the original back. No model is bundled. [Details](docs/agent/visuals.md#upscaling)
- **Remove a logo, a timestamp or a passer-by.** FFmpeg takes a still rectangle (a logo, a timestamp or a channel bug in your own recording) out of a video, a range of it, or a picture. The area is filled from the pixels around it (delogo), blurred, or pixelated. Someone who walks through a shot whose camera stands still is replaced by the background behind them, read from other moments of the same shot. Nothing to install. In the editor, right-click the clip, choose **Picture > Remove a logo, text or passer-by…** and drag a box over it; the picture shows the result as you draw. Agents use the command `remove-area` or MCP. [Details](docs/agent/visuals.md#removing-a-logo-or-timestamp)
- **3D models from a picture.** Point `BOPENCUT_IMAGE_TO_3D` at an image to 3D tool you install. One picture (a character, a prop, a logo) or a video's frame becomes a GLB model, checked like an imported one. In the editor, right-click a picture clip and choose **AI > Make 3D model**: the clip becomes a 3D clip in the same place and time, ready to turn and keyframe, and one Undo brings the picture back. No model is bundled. [Details](docs/agent/models.md#3d-models-from-a-picture)
- **A skeleton for a 3D model.** Point `BOPENCUT_AUTO_RIG` at an automatic rigging tool you install, such as UniRig. A 3D model without bones (a character from a picture, a scan) becomes one with a skeleton. In the editor, right-click a 3D clip and choose **AI > Add a skeleton**: you can then pose and keyframe its arms, legs and head, and one Undo brings the earlier model back. No model is bundled. [Details](docs/agent/models.md#a-skeleton-for-a-3d-model)
- **Open in Blender.** With Blender on the same computer, right-click a 3D clip and choose **File > Open in Blender**. Change the model there and press Ctrl+S: the clip shows the new model with the same place, time and keyframes. One Undo takes it back. [Details](docs/agent/models.md#editing-a-model-in-blender)
- **Send a scene from Blender.** Install the add-on [`send_to_bopcut.py`](blender/send_to_bopcut.py) in Blender, open a project in bopcut and press **Send to bopcut**. It arrives as one 3D scene at the playhead: each object its own clip, with Blender's camera and the movement. [Details](docs/agent/models.md#sending-a-scene-from-blender)
- **MCP apps.** The editor server answers MCP at `/api/mcp` for apps on the same computer. [Details](docs/agent/mcp.md#mcp-server)
- **Smoother scrubbing.** The editor's app menu (⚙, top right) has **Smooth scrubbing (light copies)**: FFmpeg prepares local 540p copies for scrubbing; transparent videos get transparent copies when **Allow software encoding** is on. Paused preview, playback, and export use the original media. When it stops, a **Retry** item shows right below it. The derived cache can be cleared from the same menu (*Encoder and copies*).

### Old name

It used to be called **bopencut**. The `BOPENCUT_*` settings and a few internal folder names still use that name, and the old repository address redirects here.

## Documentation

- [GOAL.md](GOAL.md) covers the goals, workflow, and stages.
- [AGENTS.md](AGENTS.md) is the entry point for agents and includes rules for code changes.
- [AGENT.md](AGENT.md) is the agent guide. Its index points to the details by topic under `docs/agent/`: CLI, MCP, draft format, notes and frames. Preferences are in AGENT.md itself.
- [docs/glossary-id.md](docs/glossary-id.md) is the glossary of Indonesian UI terms.
- [CONTRIBUTING](.github/CONTRIBUTING.md) and [SECURITY](.github/SECURITY.md) cover contribution rules and how to report a vulnerability.
- [bopcut.artiberarti.com](https://bopcut.artiberarti.com/) takes feedback (what is confusing, broken or missing), with an optional screenshot. In the editor, the feedback icon at the top right (its tooltip says *Send feedback*) opens the same form right inside the editor, and can attach the preview picture. The form also links to reporting a problem on GitHub.

## License

MIT, as with OpenCut. See [`LICENSE`](LICENSE).
