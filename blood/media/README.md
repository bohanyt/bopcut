# Media: the files of a project

The project's text knows a file by its id only. What else is known of it (its name, where it is, how long and how large) is the bin, which the server keeps beside the project. The rules are here, as messages `media.NAME`; the server reads the disk.

```json
{"do":"media.add","path":"take 1.mp4"}
{"do":"media.list"}
{"do":"place","media":"take-1","duration":20,"from":95,"fill":true}
```

## The messages

| Message | Fields | Does |
|---|---|---|
| `media.list` | `folders` | A line for each file: `take-1 video 62.5s 1920x1080 30fps 2 audio tracks "take 1.mp4"`. `MISSING` when it is not where it was, with the clips that play it. With `"folders":true`, and in a project without files, also what lies in the folders the person opened, as `media.add` takes it |
| `media.find` | `query`; `limit`, `from`, `lang` | Freely licensed pictures from Wikimedia Commons (12 by default, up to 50), or lead images from Wikipedia with `"from":"wikipedia"` and `"lang"`. A line each ends with `"ref"` for `media.add` |
| `media.add` | `path`, `url` or `ref`; `name`, `id`, `kind`, `copy`, `width`; for a building `area`, `sun` | Brings a file in. The id is made of the name (`Take 1.mp4` gives `take-1`, then `take-1-2`). The same file is not put in twice. With `copy` the server keeps a copy in the project's folder. `"url"` fetches a public picture (32 MB, 30 s); `"ref"` fetches one from Commons (at most 4096 px wide, 2560 when left out). The bin keeps its `link`, `origin` and `credit`. A video link answers: send `media.fetch`. The same address or ref twice is one file |
| `media.look` | `of`: 1 to 12 of `"take-1"`, `{"media","at","area"}` or `{"path"}`; `grid` | One sheet with each as large as fits, as a picture beside the answer, and a line for each: its size, and for one that is see-through the box of what is drawn. One that can't be read is left out with its reason |
| `media.found` | `media`; `path`, `over` | A missing file is somewhere else now. Without `path` the server looks for it in the opened folders: the same name and length in bytes, or the one file with that length and ending under another name. Where neither length is kept, it names what it found and asks for `path`: the paths stand beside the reason as `may`, too. It has to be the same kind, as long to a tenth of a second, long enough for the clips that play it, and have as many bytes as before (where that is not known, a picture of the same size), unless `over`. Where the length can't be read, send `duration` or `over`. A file that only the clips know (see "An old project") comes back the same way, under the id the clips have |
| `media.fetch` | `url`; `start` with `end` or `duration`, or `last`; `light`, `audio`, `height`, `name`, `id`, `stop` | Fetches a video from a link into the project's folder and the bin: a part, the whole video, or the last seconds of a stream that still runs. See "From a link" |
| `media.search` | `query`; `limit`, `person` | Videos by words, 10, or as many as `limit` says up to 30: a line each with title, who made it, length, views and link. Nothing is fetched. Streams that still run are left out and counted. With `"person":true` the answer has them as `"finding"`: `{"query","results":[{"url","name","seconds","by","views","over","preview"}]}`, `preview` a small picture on the site |
| `media.chat` | `url`; `person` | Where the most different people wrote at once in the chat of a stream that is over, the busiest first, 12 at most: `61-64 3 people: "wow"`. At least three people within 10 seconds, a minute between two moments. With `"person":true` the answer has them as `"busy"`: `[{"from","to","people","said"}]`. Who wrote it does not leave the server, and an `@name` inside a text is taken out |
| `media.link` | `url`; `person` | What a link is, without fetching it: title, length, captions, and of a running stream the seconds it can give. With `"person":true` the title, who made it (`by`), its `picture`, those seconds (`from`, `to`, `long`), whether there are `captions` and a `chat`, and whether what is said can be heard here (`hears`) are values too |
| `media.words` | `media`, `words` | The words said in a recording: `[{"text","start","end","highlight"}]` or `[["so",0.5,0.8]]`, in seconds of the file; a fourth number, or `sure`, from 0 to 1, is how sure the program is that heard it. They are put in the order of their starts. An empty list takes them away. `heard`, as `[[0,30],[60,90]]`: the list is what was said in those seconds; the words of the rest stay, and an empty list means that nobody speaks there. A stretch ends with the file at the latest |
| `media.said` | `media`, `clip` or `url`; `from`, `to`, `last`, `find`, `language`, `person`, `stop` | What is said, a line for each stretch of speech: `6-6.9 So this works.` A pause, the end of a sentence or 14 words end a line; 60 lines at most, then where to go on. A word counts when a part of it lies in `from` to `to`, and its line has its whole time. With `"person":true` the answer has all lines as `"said"`: `[[6,6.9,"So this works."]]` |
| `media.rename` | `media`, `name` | Another name in the list. The file on disk keeps its own |
| `media.remove` | `media` | Takes a file out. Refused while clips play it; it names them. A copy in the project's folder lies aside with its words for 30 days, and comes back with a clip that plays it (`server/removed.js`) |
| `media.renew` | `path`; `check`, `over`, `only`, `person` | Files that another tool wrote again: those in the folder (8 deep, 2000 at most) that have the name of a file of the project and other bytes take its place, under the same id, so every clip shows the newer one. One that is too short for its clip stays out and is named; `over` takes it. Of several with one name the folder tells which is meant, and nothing is guessed. Recordings made here stay. `check` only says what would change, and `only` names the files that are taken, by id. With `"person":true` the values say it too: `files` with what becomes of each (`is`: `newer`, or `short` with the seconds a clip `needs`, `length`, `kind`, `font`, `unread`), its `clips` and its length as it `was` and is `now`; `unsure`, `same` and `new` |

The server asks five more itself: `media.plan` (what to fetch for a link, and what it is called), `media.full` (the full version of a light copy is there), `media.of` with `clip` (the file a clip plays, and its facts), `media.lost` (the files that clips play and the bin does not know: `[{"id","name","kind","duration"}]`; an editor asks it for its own list), and `media.name` with `name` and `taken` (a name every system takes, and that none of `taken` has).

**A 3D model of another program** (.fbx, .obj, .dae, .stl, .ply, .gltf, .vrm) becomes a .glb. A page does it for the person, the server for an agent (`server/other-models.js`): there without the pictures inside of a file, which it says, and without .dae.

**A GIF** becomes a video (MP4) in the project's folder when nothing shows through it: that has a length, can be trimmed and played slower. The same GIF is one file. With `"kind":"image"`, with see-through parts, or without FFmpeg it stays a picture that goes round and round. An animated WebP is such a picture too, an animated PNG stands still, and a Lottie animation moves: `.lottie`, or a `.json` that is one, which is kept as `.lottie`.

**A phone's photo** (`.heic`, `.heif`) becomes a JPEG of the same size, the right way up, with what its colours mean (`server/heic.js`): browsers can't show the first. The same photo is one file. It needs FFmpeg.

**A video or sound the browser can't play** (HEVC of an iPhone, a camera's format) is made into an MP4 or M4A that every browser opens (`server/playable.js`), for a file a person brings in the page. The page sends `remade` with a mark of the file (`web/remake.js`) before any of its bytes: one that was made before, in this project or another, is taken then, and nothing is sent or made. One is made at a time, the page says how far it is and can stop it, and room on the disk is looked at first. A bright recording (HLG, also Dolby Vision 8.4 which lies on it, and PQ) gets the colours of an ordinary screen: a white page stays nearly white, and only what is brighter is pressed together. In the editor's own window `original` says where the person has the file, and "Convert again" makes it anew from there. Agents never see that place.

**A photo around a place with its real light** (`.hdr`, Radiance) becomes a PNG twice as high, which is what a 3D scene lights itself from (`server/hdr.js`): the photo above, and below as grey how many times brighter than white each point is. 8192x4096 at most; it is halved until it is 4096 across. The same photo is one file.

**A building saved in Minecraft** (`.litematic`, `.schem`, `.schematic`, `.nbt`; 64 MB at most) becomes a 3D model (`server/buildings.js`), all of it, or one `area` of it as a set with its light worked out; `sun`, `[x,y,z]`, is the way toward the first light. The answer says its size, its areas with the spots in them, and which blocks have no looks. The looks come from the game on that computer, or from the `.jar` that `BLOOD_MINECRAFT` names.

**An old project** comes as its text alone, so the bin knows none of its files. `media.list` names each one as `MISSING` with what the clips say of it (the name of the first clip, the kind, the length), the check before an export finds them missing, and `media.found` brings each back under the id the clips have: by the name in the opened folders, when one file has it and the clips say how long it is, or from `path`. It has to fit: a video for a video, a picture or a 3D model for a picture, a file with sound for a sound, and as long as the clips say, unless `over`. Then the old clips play it, and no step is made for it.

**From a link.** The rules are in `link.blood`, the fetching in `server/links.js`: yt-dlp for the sites it knows, FFmpeg for the cuts.

- *A part* begins exactly at `start`: second 0 of the file is that second of the video. Times are seconds or as a clock shows them (`"1:02:03"`, `"1h2m3s"`), and without `start` the link's own `t=` counts. 30 minutes are the most at once, also for a whole video. `height` is the shorter side of the picture, 1080 at most without it.
- *A stream that still runs*: `last` takes its last seconds, or `start` and `end` in seconds from its beginning, as far back as the site gives them. Only the pieces of those seconds are fetched. An encrypted stream can't be.
- *By what is said*: `media.said` with `url` reads the captions, `find` the lines with some words; then `media.fetch` takes that part. A person reads the same lines in the window for links (`web/link-parts.js`), and a press on one picks the part.
- *By what is heard*: a stream that still runs has no captions yet, and some videos never get any. When the person gave a key for a service that writes down what is said (`server/speak.js`), `media.said` with `url` has it heard (`server/link-words.js`): of a stream its `last` 600 seconds, or `from` and `to`; an hour at most at once. Only the sound of those seconds is fetched, in the smallest version there is. What was heard is kept for two hours, so that the next minutes cost only those minutes. `stop` ends it.
- *By its chat*: `media.chat` tells where the most people wrote at once. They write after they saw it, so the part begins 25 seconds before.
- *It takes time.* A call waits 25 seconds, then says how far it is. The same call again goes on waiting for the same file; what comes after it in a list is not run before. When the file is there it is in the bin, also when nobody asks again. The same part of the same video is not fetched twice. `stop` ends it.
- *A light copy first*: with `"light":true` a whole video comes small (360 points on the shorter side), which takes seconds, and the full one is fetched after it, one video at a time. The bin has the size of the full one from the start, so clips are laid out for it, and `"light":{"height"}` until it is there. Then the same file of the project is the full one, as a new file on the disk: a page that reads the small one goes on with it until it has not read for 20 seconds. The same call without `light` waits for the full one, with `stop` it is left at the small one (`"stopped":true`). One that is more than a second longer or shorter than the small copy is not taken: the site has another video there by then. A page waits with the message `full` of the server (`server/media-http.js`), and an export there can wait too. It goes on when the server is started again. The thing `media` marks such a file with `"light":true`, for who exports.
- *The bin keeps where it is from* (`link`, `linkFrom`, `linkTo`), and the list shows it: for the credit, and to fetch more of it.
- *Only public addresses.* A link to this computer or its network is refused, also after a redirect, or when a name's address changes: yt-dlp and FFmpeg go through a proxy that looks at each connection (`server/public.js`). One request may take 4 GB and an hour.
- *Settings*, in the server's environment: `BLOOD_YTDLP` (the program), `BLOOD_YTDLP_COOKIES_FROM_BROWSER` (as `firefox`, for sites that need a login; what the person picks in "Setup" of the first page goes before it), `BLOOD_FFMPEG`.

**Names.** Windows refuses `< > : " / \ | ? *`, a point or a space at the end, and whole names such as `NUL` or `COM1` with any ending. Such a letter becomes `_`, the end is cut, and a kept name gets `_` before it. Two names that differ only in the case of their letters are one name there, so the second becomes `take (2).mp4`.

**Where a file may be.** In a folder the person opened (`--folder` of the server, or opened from the editor), or among the project's own copies. The server follows a path to where it really is before it compares, so a link inside an opened folder that leads out of it is outside. An agent can't open a folder.

**Facts.** The server reads them with `ffprobe` of FFmpeg: kind, length, picture size as shown (a turned phone video is tall), frames a second, audio tracks. A 3D model (.glb) needs no ffprobe and has no length; what is in it is read when a message asks (`server/model-file.js`). A file of colors (.cube, kind `lut`) has no length either: `looks.lut` puts it on a clip. A font (.ttf, .otf, .woff, .woff2, kind `font`) has the `family` it calls itself, its `weight` (a number, or `[from,to]`) and `italic`; the texts of that family are its users. Without ffprobe the caller sends `duration` (and `width`, `height`). The server fills them into the calls that ask for them (`agent/wants.txt`: `place` and `transform` get `kind`, `length`, `width`, `height`), so `"fill":true` needs nothing more.

**A small copy of a large video** (`server/small.js`) is for a preview that moves: H.264, 1280 pixels on the longer side, a key frame at least every half second, no sound, and every frame at its own time, which is compared with the original before a copy is kept. Only a video of more than 1920x1080 pixels gets one, none in HDR, in colors other than Rec. 709 or that one can see through. The bin knows nothing of it and an agent can't ask for it: the list a page gets says `"small":true`, and `/media/PROJECT/ID?light=1` is the copy. It is off until a person turns it on (`{"do":"small","on":true}` to `/media/PROJECT`); the page offers that once, and says how long it takes and how much space it needs. A graphics card that can encode does it, else the processor. The copies lie in `.small` beside the projects, 8 GB at most, those used longest ago go first. One is made at a time, below normal priority, and none while a page that exports says `"pause"`.

**The bin** is `<project>/kept/media.json`: `{"files":[{"id","name","path","kind","copied","duration","width","height","fps","audio","bytes","words","heard","link","linkFrom","linkTo","origin","credit","light","family","weight","italic","for"}]}`. `"for":"mask"` is the mask of a cutout (`cutout/README.md`), `"for":"plate"` the background that a box over something shows (`looks/README.md`): `media.list` leaves them out while their file is there, and names those that no clip has any more. It is never taken away by itself. Every message gets it as `"kept"` and gives it back as a value `"kept"` (`contracts/features.md`, "What a package keeps outside the project"). It is not part of a step: bringing a file in is not undone by undo.

## What is held by a test

| Behaviour | Test |
|---|---|
| An id from the name, facts kept, a picture without a length | `media_tests` "a file gets an id from its name" |
| The same file once, two files with one name | `media_tests` "the same file is not put in twice" |
| A light copy and the full one after it | `media_tests` "a whole video may come small first", `links.test` "a whole video comes small at once" |
| A font: its family, and the texts in it hold it | `media_tests` "a font has the family it calls itself", `media.test` "a font comes into the bin" |
| A small copy of a large video | `small.test` |
| Videos by words | `media_tests` "videos by words", `links.test` "videos by words" |
| The busiest moments of a chat | `media_tests` "the busiest moments of a chat", `links.test` "where the most people wrote at once" |
| Names Windows refuses | `media_tests` "a name Windows refuses" |
| The list, missing files with their clips | `media_tests` "the list says what a file is" |
| A clip's file, renaming, a file that clips play stays | `media_tests` "the file of a clip" |
| A file found again is the same recording | `media_tests` "a file found again" |
| Newer files from a folder: the same id, too short, unsure, recordings, copies | `media_tests` "newer files take the place", "a newer file that is too short", "a person sees what newer files would do"; `server/tests/media.test.mjs` "newer files from a folder" |
| The files of an old project: named, brought back under their ids, only ones that fit | `media_tests` "files that only the clips know"; `server/tests/media.test.mjs` "an old project" |
| Words: checked, in order, given back; another recording's; what is said as lines | `media_tests` "the words of a recording", "what is said reads as lines" |
| Words of a part of a file; files in the settings of a 3D scene | `media_tests` "words of a part", "a file in the settings" |
| Paths: outside the folders, `..`, a link that leads out, the project's text | `server/tests/media.test.mjs` "a path leads to a file" |
| ffprobe's answer: video, turned, picture, sound with a cover | the same file, "what ffprobe says" |
| An agent brings a file in; `fill` and the length of the file; no ffprobe | the same file, "an agent brings a file in" |
| What a missing file may be, and the others of its folder | the same file, "a page hears which files a missing one may be" |
| A copy, missing and found again, removal | the same file, "a copy with the project" |
| Words kept beside the project, captions of a clip without sending them, the export's check | the same file, "the words of a recording" |
| Masks of cutouts: not in the list, kept while a clip has them | `media_tests` "the mask of a cutout" |
| Backgrounds behind boxes: the same | `media_tests` "the background behind a box" |
| Two agents at once | the same file, "two agents bring in files of one name" |
| A page sends a file, brings one in from a folder; everybody hears of it | the same file, "a page sends a file" |
| A copy whose file is refused goes again | the same file, "a copy for a file that is not taken" |
| Which part of a link is meant, its limits, its name, the same part twice | `media_tests` "a link and a part of it", "what a link is" |
| Fetching with a program in yt-dlp's place: a part, a whole video, waiting, stopping, captions, failures | `server/tests/links.test.mjs` |
| Pictures from a public address; a redirect inside this computer; html; one too large; the same twice | `server/tests/webpicture.test.mjs` |
| Pictures from Commons by name and by ref; Wikipedia; busy site; licence; redirect; credits | `server/tests/pictures.test.mjs`; `find_tests` "a search has each picture", "a picture that comes in" |
| A data picture dropped on the timeline lands as a clip | `check/subjects/webpicture.mjs` |
| The last seconds of a stream, to the picture; addresses that are not public | the same file, "the last seconds of a stream", "only public addresses" |
| Bytes in parts, a changed file, opened folders | `server/tests/media-http.test.mjs` |

## What waits

| What | Why |
|---|---|
| A caption call gets all the words of its file; only those the clip plays would do | The journal holds the call: worth it for long recordings |
| A light copy of a whole video first, and the full one in its place later | The editor has no other place for a second file of one id yet |
| Searching videos | After the links |
| Hearing a stream that still runs without a key for a service | The model of the page would have to get the sound of a link |
