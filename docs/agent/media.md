# Agent guide: Media

Part of the [bopcut agent guide](../../AGENT.md): footage candidates, sections from links, images, sound effects, music, moments in long footage, videos the browser cannot decode and scrub proxies.

## Footage candidates

For one moment of a project (a goal: a script line, a beat, a highlight), propose a few files that could fill it instead of placing one. The person sees them as cards in the editor's **Candidates** tab and picks:
- **Find what is there:** `find_media` (MCP) or `bun run agent find-media` lists the media under `AGENT_FILES_ROOT`: the person's footage folder, fetched sections, music and sound effects.
  - **Input:** `{query?, type?, folder?, limit?}` (CLI flags `--query`, `--type`, `--folder` and `--limit`).
  - **Matching:** a file matches when words of its name or folders start with the query's words. Words are split at punctuation, camelCase and digits, and accents are ignored, so a folder name works as a tag.
  - **Order:** more of the query's words first, then words in the file name before words in its folders, then the newest. Without a query, the newest files come first.
  - **Each result:** `{path, type, size, modified, matched?, duration?, width?, height?}`. A video or audio file has its length, and a video also its picture size, so a vertical shot is easy to tell. The answer also has `found`, how many matched.
  - **What is skipped:** hidden folders, `node_modules`, and the workspace's own folders (`frames`, `exports`, `proxies`, `trash` and the like) when the workspace is inside the root.
  - **Each call reads the folder again,** so a file fetched a moment ago is found. Nothing is cached or written. A folder with more than 50,000 media files is searched in part (`truncated: true`): narrow it with `folder`.
- **Propose:** fetch the files first (sections with `retrieve.ts section`, images from Wikimedia Commons or the web, files already under `AGENT_FILES_ROOT`), then call `propose_candidates` with `{projectId, goalId, label, target: {start, duration?, track?}, items}`. `target.start` is the second on the Mix's timeline where a pick goes; `duration` is how long it plays (by default its range, 5 s for an image); `track` names the track it goes on when that track has room there (otherwise, and by default, the first track of its kind with room, or a new one); a pick always starts at `target.start`, so it skips a track that would move it, such as an empty main track, whose first clip starts at 0. `replaces` is the agent id of a placeholder that the first pick takes the place of, in the same Undo step. Each item is `{title, path, why?, start?, end?, type?, momentId?}`: `path` is under `AGENT_FILES_ROOT`, `start`/`end` are seconds of that file, `type` (video, image, audio) defaults from the extension, and items that show one moment from different openings share a `momentId`. 1 to 6 items; 2 or 3 is usually right. Fetch sections with some seconds before and after the range: the clip is trimmed to the range, and the rest stays as handles for the person to trim longer.
- **A script line:** after `assemble`, each line left with a placeholder has a ready target in the answer's `targets` (`{"A03": {start, duration, track: "Main", replaces: "todo-A03"}}`). Propose with the line's code as `goalId` and that target: the first pick takes the placeholder's place on the main track, for the line's length.
- **The same goalId again** replaces that goal's cards. A card is the same file and range: one the person rejected stays rejected when you propose it again.
- **Pick:** the file comes into Media (once, also when picked again later), and a clip of its range goes at `target.start` with `agentId` `candidate-<goalId>`, selected, with the playhead there. A later pick for the same goal takes that clip's place: the same clip id, track and start (the person may have moved it), the new file and range, cut where the next clip on the track starts. A picture in a picture's place keeps how it looks (transform, opacity, keyframes, effects, masks, muted source sound); a sound in a picture's place, or the other way round, goes on a track of its kind. Each pick is one Undo step. A locked pick is not swapped. To place the best one yourself, add it in a draft with that `agentId`.
- **What the person chose:** `list_candidates` returns `{goals, decisions}`: the cards per goal, `rejected: true` on the ones they turned down, and their decisions oldest first (`{at, goalId, candidateId, action: pick | reject | restore}`, the last 500). Read it before proposing again, and learn what they pick and what they reject. A pick they undid stays in the decisions; the timeline says what is placed.
- **Storage:** `AGENT_WORKSPACE/candidates/<projectId>.json` (at most 100 goals). The tab reads it when it opens and when the window gets focus again, and writes the person's decisions through `POST /api/agent/candidates?projectId=` with `{goalId, candidateId, action}`.
- **CLI:** `bun run agent candidates --project-id ID` prints the same as `list_candidates`. `--propose FILE` (or `-` for stdin) proposes one goal, or a JSON list of them, with the same fields as `propose_candidates`; a bad one stops there and says which, and the ones before it stay saved. The editor server can be closed.

## Media from links (sections, not whole videos)

A part of an online video (for example 20 seconds of a 3-hour stream) can be used without downloading the whole video. yt-dlp downloads only the requested range and re-encodes it with key frames at the cuts, so the file starts exactly at the requested time. For a range over the configured limit, ask for a shorter section. Running live streams are refused until their replay exists. Files land in `AGENT_FILES_ROOT/retrieved/`, cached by link and range. Each new cache entry publishes media and source details together in an asset folder. Use the returned relative path for the media. Older cache paths continue to resolve.

The `retrieve.ts`, `sfx.ts` and `music.ts` commands accept `--timeout SECONDS`. A timeout or Ctrl+C cancels the command and reports the interrupted stage. API requests cancel on disconnect. Jobs remove their scratch files after their subprocesses stop. An identical request that is still waiting can continue a shared download. If yt-dlp is configured to use a cookie file, it uses a private copy for the job.

- **In a draft or bundle:** use an asset with `url` instead of `path`: `{url, start, end | duration, type, name, height?, audioOnly?}`. Times are seconds, `1:02:03` or `1h2m3s`, and `start` defaults to the link's own `t=`. The editor fetches it before applying the draft. `draft-result.json` reports `retrieved: [{path, name, source}]` for that op, so later drafts can reuse the `path`. Element times (`trimStart`) are relative to the section: 0 is `start`.
- **Without the editor:** `bun apps/web/scripts/retrieve.ts section <url> [--start T] (--end T | --duration T) [--height N] [--audio-only]` prints the same result as JSON. `bun apps/web/scripts/retrieve.ts frame <url> [--at T] [--width N]` saves one frame (JPEG) under `retrieved/frames/`, so you can look before fetching a section.
- **Finding videos by keyword:** `bun apps/web/scripts/retrieve.ts search <query> [--limit N]` lists YouTube videos for a query (default 10, up to 30) through yt-dlp, without downloading anything. It prints `{results:[{url, id, title, channel?, duration?, views?, wasLive?, thumbnail?}], skippedLive}`. `duration` is in seconds. Running and upcoming live streams are left out and counted in `skippedLive`; `wasLive` marks a replay of a past stream. Look at a frame or fetch a section of a result with its `url`.
- **HTTP:** `POST /api/agent/retrieve` with `{kind:"section", url, start, end|duration, height?, audioOnly?}`, `{kind:"frame", url, time, width?}` or `{kind:"search", query, limit?}`. Errors are `400` (bad request) or `502` (the tool failed), with `{error}`.
- **In the UI:** the link button in the Assets panel ("Add from a link").
- **Files from web pages:** dropping an image, video or sound dragged from another web page (an image search result, any `<img>`), or pasting an image link, saves it to `retrieved/web/` and adds it. Search-result links (`imgurl=`) resolve to the full image. `POST /api/agent/retrieve` `{kind:"file", url}` does the same for agents; its result has `mime`, the type read from the file's own bytes. Only images (PNG, JPEG, GIF, WebP, AVIF), videos (MP4, MOV, WebM) and sounds (MP3, WAV, Ogg, FLAC, M4A) up to 100 MB are accepted, whatever the server's Content-Type says. SVG is refused. Links and every redirect must point at public addresses (see the network policy below). A drop holding several images adds up to 10 of them. Copying clips in the editor puts a marker on the system clipboard, so pasting gives back the clips, not an image copied earlier.

Settings, in `apps/web/.env.local` or the environment:
```
BOPENCUT_YTDLP=yt-dlp                       # or a command, e.g. "python -m yt_dlp"
BOPENCUT_FFMPEG=ffmpeg                      # or a full path to ffmpeg
BOPENCUT_YTDLP_COOKIES_FROM_BROWSER=        # e.g. firefox, for sites that need a login (a browser chosen in the home page's Accounts tab comes first)
BOPENCUT_VIDEO_ENCODER=libx264              # h264_nvenc, h264_qsv, h264_amf, h264_videotoolbox use the GPU (see conversions for the default there)
BOPENCUT_RETRIEVE_HEIGHT=1080               # maximum video height
BOPENCUT_RETRIEVE_MAX_SECONDS=1800          # longest section allowed
BOPENCUT_RETRIEVE_MAX_MB=4096               # data one yt-dlp run may receive from the sites
BOPENCUT_RETRIEVE_MAX_MINUTES=60            # time one yt-dlp run may take (decimals allowed)
```
Links must point at public addresses. Links to this machine or the local network are refused unless `BOPENCUT_ALLOW_PRIVATE_URLS=1` is set. An address counts by its value, so an IPv4 address written inside an IPv6 one is checked as that IPv4 address. Web files and sounds are checked again when the connection opens, so a name whose DNS answer changes after the first check is still refused. yt-dlp, and the ffmpeg it starts, go through a local proxy that connects only to public addresses. A redirect, manifest, media or caption link that leads to this machine or the local network then fails with an error naming that host. While this proxy is used, a proxy set in yt-dlp's own config is not; `BOPENCUT_ALLOW_PRIVATE_URLS=1` turns the proxy off as well. Each yt-dlp run (a section, frames, a transcript, online music or a cookie check, with the ffmpeg it starts) is stopped once the sites have sent it more than `BOPENCUT_RETRIEVE_MAX_MB`, counted at the proxy, or once it has run `BOPENCUT_RETRIEVE_MAX_MINUTES`; the error names the limit. Without the proxy only the time limit applies. Playlist pages are refused, and a video link that also has `list=` takes only that video. Browser requests to the agent API must come from the editor's own origin (same host and port); clients without an `Origin` header, such as CLIs, are allowed.

Users are responsible for having the rights to the media they fetch.

## Images from Wikimedia Commons

Freely licensed pictures (photos, scans, paintings, maps; no SVG) come from Wikimedia Commons, with no account or key.

- **Search:** `bun apps/web/scripts/images.ts search <query> [--limit N]` (at most 50, default 12), or `POST /api/agent/images` `{kind:"search", query, limit?}`. It answers `{results:[{ref, title, width, height, mime, previewUrl, pageUrl, license, licenseUrl?, author?, description?, attributionRequired, credit}]}`, the most relevant first. `previewUrl` is a small rendering to look at; `credit` is a ready line such as `Ann Example, CC BY-SA 4.0, via Wikimedia Commons`.
- **A person, place or thing:** `--source wikipedia` (`source:"wikipedia"`) lists instead the lead images of the Wikipedia articles found for the query, in the order of the articles, often the clearest picture of the subject. `--lang CODE` (`lang`) picks the edition, such as `id` (default `en`). Each result has the same fields plus `article: {title, url}`. Only free images kept on Commons are listed: an article whose lead image is not free, or that has none, is left out. Get one with its `ref`, as above.
- **Get one:** `images.ts get <ref> [--width PIXELS]` or `{kind:"get", ref, width?}`, with `ref` the file title from the search (`File:Red Panda.JPG`). It saves the picture under `retrieved/web/`, as a dropped web image is saved (the same checks and cache), at most `width` pixels wide (default 2560, at most 4096): the original when it is that small and a PNG, JPEG, WebP or GIF, otherwise Commons' rendering at that width (a JPEG). The answer has the asset `path` for drafts and bundles, `credit`, `source.pageUrl` (the file page) and `image` (the search fields).
- **Credit what you use.** Most licenses (CC BY, CC BY-SA) require the author's name and the license wherever the video is published: put each `credit` line in the description or the end credits, and tell the person which images need it (`attributionRequired`). Public-domain and CC0 images need none, though a credit is still courteous. Wikimedia's search sometimes sheds load; a busy answer is asked again once, then reported.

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

## Videos the browser cannot decode

The editor decodes video in the browser, so some files a tool such as ffprobe reads (and `find-media` lists) still cannot be imported as they are: SpeedHQ (NDI recordings), ProRes, DNxHD, QuickTime Animation, and HEVC in a browser without it. Draft and bundle paths go through the same decoder. When the editor's server has FFmpeg, such a file is converted on import, also when it comes from a draft or bundle:
- **Transparent pixels** (an alpha plane that is not fully opaque in the frames sampled at 0, ¼, ½ and ¾ of the length): VP9 WebM with alpha (`yuva420p`).
- **Otherwise:** H.264 MP4, or VP9 WebM when the browser has no H.264 decoder either. The H.264 encoder is `BOPENCUT_VIDEO_ENCODER` when FFmpeg lists it. Unset, it is the first GPU encoder (`h264_nvenc`, `h264_qsv`, `h264_amf`; `h264_videotoolbox` on macOS) that encodes a test frame, found once while the server runs. `libx264` is used when there is none, when the setting is `libx264`, and for any file the GPU's encoder fails on; an encoder that failed is skipped for five minutes.
- **Sound:** every audio track is kept (Opus in WebM, AAC in MP4).
- **Name:** the asset is named after the file with the new extension (`take.mov` becomes `take.webm`). Importing the same file again reuses the converted asset.
- **One at a time:** conversions run one after another, at low priority, behind the job gate (`BOPENCUT_CONVERT_NORMAL_PRIORITY=1` runs them at normal priority without a job slot: faster where the system keeps a low-priority job at base clock, with a slower editor meanwhile). The editor sends one at a time too; its toast says how many of its files are ahead of one that waits (or only that it waits, when the server holds it behind another conversion), shows the percent done and about how long is left once FFmpeg reports it, and has Cancel.
- **FFmpeg check:** before a file is sent, the editor asks `GET /api/agent/video-convert` (no `progress`): `503` with `{error}` when FFmpeg or ffprobe is missing or fails to start, `200` otherwise (also when they are too slow to answer, which the conversion then reports). Nothing is uploaded after a `503`. The server remembers found tools until it restarts.
- **Progress:** a request with `X-Bopencut-Convert-Id: <id>` (8–64 letters, digits, `-` or `_`) reports on `GET /api/agent/video-convert?progress=<id>`, a server-sent event stream: `progress` events with `{"stage":"waiting"}` or `{"stage":"converting","fraction":0.42,"secondsLeft":31}` (either may be `null` while unknown), at most twice a second, then one `done` event.
- **Stuck encodes:** once FFmpeg starts reporting, an encode whose written time stops growing for five minutes (or that writes no first frame in that time) is stopped, instead of running until the time limit. A GPU's H.264 encoder then gives way to the next encoder, as when it fails; otherwise the conversion fails with `422` and that reason. From 99% on, while FFmpeg finishes the file, it is not watched, and time the computer sleeps is not counted. `convert-video` and `join-recording` stop stuck encodes the same way.
- **HTTP:** `POST /api/agent/video-convert` with the file as the body answers the converted file. `X-Bopencut-Video-Target: vp9` asks for VP9 instead of H.264; the answer has `X-Bopencut-Video-Alpha: 1` when transparency was kept. Errors, with `{error}`: `400` (empty file), `413` (too large), `422` (no video, or FFmpeg failed or got stuck on the file), `503` (no FFmpeg, an FFmpeg that cannot start, or one without the encoder the file needs, such as `libvpx-vp9` for transparency; the import then says which, with a button to Setup), `504` (over the time limit). The GIF route answers these `503`s the same way.
- **When it fails:** without FFmpeg, or when the conversion fails, a draft op that adds the file fails with `Failed to save asset: <path>: <reason>` (a bundle import fails with the same text). The op's result in `draft-result.json` (and in the MCP answers) keeps that text and adds `undecodable: [{path, codec, hasAlpha, target, ffmpegAvailable}]`, one entry per video of the op:
  - `codec`: as the reason names it (`SHQ7`, `HEVC`, `H.264`), or `null` when the file does not say.
  - `hasAlpha`: `true` for a codec that can carry transparency (SpeedHQ with alpha, ProRes 4444, QuickTime Animation, PNG, HAP Alpha); the conversion keeps it when a frame uses it.
  - `target`: what a conversion would likely make: `vp9-webm-alpha` for a codec that can carry transparency (an opaque file of that codec still becomes H.264 MP4; `convert-video` answers the real one), else `h264-mp4`, or `vp9-webm` (H.264 in a browser without an H.264 decoder).
  - `ffmpegAvailable`: `false` when the editor's server has no FFmpeg that can convert (set `BOPENCUT_FFMPEG`, or run Setup), `true` when it has one and the conversion failed, `null` when it was not asked or did not answer (a browser without WebCodecs, no editor server, or the file could not be sent).
  - Then convert the file ahead of time (below) and add the new path, or choose another file.
- **Ahead of time (agents):** `bun run agent convert-video --file PATH [--replace]` (MCP `convert_video`, with `path` and `replace`) converts a file under `AGENT_FILES_ROOT` by the same rules and saves it next to the file, as `PATH.webm` (transparency) or `PATH.mp4`. A draft or bundle that adds the new path then imports it as it is, with no conversion in each project. Without `--replace`, a conversion of either name that is newer than the file and holds the codec this command writes is answered as it is.
  - **Answer:** `{path, source, codec, hadAlpha, target, encoder, converted, asset}`. `codec` is the source's, `target` is `vp9-webm-alpha` or `h264-mp4`, `encoder` is the one that converted it (`null` when nothing was converted), and `asset` goes into a draft's add op as it is.
  - **Limits:** it runs at low priority, behind the job gate; in the editor's server (MCP), also one at a time with the imports' conversions. The encode stops after `BOPENCUT_CONVERT_MAX_MINUTES`, and a converted file of `BOPENCUT_CONVERT_MAX_MB` or more is not saved. The CLI's `--timeout` has no default limit of its own.
  - **Failures:** a failed, cancelled or timed-out run leaves an earlier conversion as it was. Without FFmpeg it says to install it or set `BOPENCUT_FFMPEG`.
- **Split recordings (agents):** a recorder that starts a new file every few minutes, or after a dropped NDI connection, leaves one recording in many files. `bun run agent join-recording --folder DIR [--plan] [--replace]` (MCP `join_recording`, with `folder`, `plan` and `replace`) finds them among the folder's videos (not its subfolders) and joins each recording into one video the browser plays, beside its first part.
  - **Finding them:** ffprobe reads each file's format, start timecode, creation time and length. Parts share one format, and each starts where the one before ended or after a gap of up to 60 s. The order comes from the start timecode, else the creation time, else when each file was last written.
  - **Joining:** parts with a start timecode are joined in real time: each where it started, with the gaps transparent (or black) and silent, so the join stays in sync with a separate audio recording. Other parts are joined back to back: the gaps their creation times show (to a few seconds) are not filled, and `gaps` and `longestGap` say how many and how long. The join is `NAME joined.webm` (VP9 with transparency) when the first part's frames have transparent pixels, else `NAME joined.mp4` (H.264), NAME being the first part's name. It is encoded once, by the rules of a single conversion.
  - **Check first:** `--plan` says which recordings it found and how it would join them, and writes nothing.
  - **A guess is not joined:** a recording ordered only by last-written times is answered with `joined:false` and a reason. Pass its files in order with `--file PATH --file PATH... --in-order` (MCP `paths` and `inOrder`) to join them back to back.
  - **Answer:** `{plan, recordings, separate, unreadable}`.
    - Each recording has `{parts, timing, realTime, duration, gaps, longestGap, joined, reason?, path?, hadAlpha?, encoder?, converted?, asset?}`. `timing` is `timecode`, `created`, `modified` or `given`, and `asset` goes into a draft's add op in place of the parts.
    - `separate` and `unreadable` list the files in no recording and the files ffprobe could not read as video.
  - **Limits:**
    - A join newer than every part is answered as it is (`converted:false`) unless `--replace` is given.
    - Limits and failures are as for `convert-video`, per recording: a recording that fails (FFmpeg, the time limit, the size limit, a target in use) is answered with its reason, and the next one is still joined. A stop, a full disk or a missing FFmpeg ends the call. The CLI's `--timeout` covers the whole call.
    - At most 500 gaps are filled in one join, and at most 2000 files are read in one call.

Settings:
```
BOPENCUT_CONVERT_MAX_MB=16384               # largest file converted, and largest converted file
BOPENCUT_CONVERT_MAX_MINUTES=180            # time one conversion may take once the file is in
BOPENCUT_CONVERT_NORMAL_PRIORITY=           # 1: conversions at normal priority, without a job slot
BOPENCUT_VP9_CPU_USED=                      # 0-8, VP9 speed for conversions, GIFs and cutouts; higher is faster at some quality
```

## Local scrub proxies

Optional FFmpeg and its accompanying ffprobe create disposable 540p all-intra video under `BOPENCUT_DATA/proxies`: H.264 MP4, or VP9 WebM that keeps the alpha for a transparent VP9 WebM (what transparent videos are converted to). VP9 with alpha has no hardware encoder, so those proxies are made only with Allow software encoding on. Keep this derived directory out of project copies and external project-writing scripts. Assets keep their original IDs and files. Agent captures and exports always use originals. `BOPENCUT_PROXY_LIMIT_BYTES` and `BOPENCUT_PROXY_FREE_BYTES` override the default cache budget and free-space reserve. With `BOPENCUT_PROXIES=manual`, opening a project starts no tool: existing proxies are used, and new ones are made only after the person turns on Smooth scrubbing in the editor's app menu (⚙). Preparation stops when FFmpeg is not found, its check fails or takes over a minute, or it fails on three videos in a row. The menu shows the reason under Smooth scrubbing, with Retry (and Allow software encoding when no hardware encoder was found) right below it; the software choice, disk usage and Delete are in its Encoder and copies submenu. It is tried again when a project is opened, with Retry, or when the setting is changed, not on its own.

**Background work waits its turn.** Some FFmpeg work runs in the background on the server: proxies, pause and loudness scans (`clean-takes`, `silence-plan`), music beats, export reviews, and the audio sent for words. Each run takes a job slot first. There are as many slots as half the cores; `BOPENCUT_JOB_SLOTS` overrides that. An export the server renders holds a slot while it runs, so the editor comes first. While free memory is low, a run starts only when nothing else runs. Low means under `BOPENCUT_JOB_MIN_FREE_BYTES`, by default the larger of 1 GiB and a tenth of the memory. Waiting runs start in order as others finish, and a cancelled one leaves the queue. A tool can therefore take longer when the machine is busy: give it a longer `--timeout` rather than starting it again.
