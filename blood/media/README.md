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
| `media.add` | `path`; `name`, `id`, `kind`, `copy` | Brings a file in. The id is made of the name (`Take 1.mp4` gives `take-1`, then `take-1-2`). The same file is not put in twice. With `copy` the server keeps a copy in the project's folder |
| `media.found` | `media`; `path`, `over` | A missing file is somewhere else now. Without `path` the server looks for it in the opened folders: the same name and length in bytes, or the one file with that length and ending under another name. Where neither length is kept, it names what it found and asks for `path`. It has to be the same kind, as long to a tenth of a second, and long enough for the clips that play it, unless `over`. Where the length can't be read, send `duration` or `over`. A file that only the clips know (see "An old project") comes back the same way, under the id the clips have |
| `media.words` | `media`, `words` | The words said in a recording: `[{"text","start","end","highlight"}]` or `[["so",0.5,0.8]]`, in seconds of the file. They are put in the order of their starts. An empty list takes them away |
| `media.said` | `media` or `clip`; `from`, `to` | What is said, a line for each stretch of speech: `6-6.9 So this works.` A pause, the end of a sentence or 14 words end a line; 60 lines at most, then where to go on. A word counts when a part of it lies in `from` to `to`, and its line has its whole time |
| `media.rename` | `media`, `name` | Another name in the list. The file on disk keeps its own |
| `media.remove` | `media` | Takes a file out. Refused while clips play it; it names them. A copy in the project's folder goes with it |

The server asks three more itself: `media.of` with `clip` (the file a clip plays, and its facts), `media.lost` (the files that clips play and the bin does not know: `[{"id","name","kind","duration"}]`; an editor asks it for its own list), and `media.name` with `name` and `taken` (a name every system takes, and that none of `taken` has).

**An old project** comes as its text alone, so the bin knows none of its files. `media.list` names each one as `MISSING` with what the clips say of it (the name of the first clip, the kind, the length), the check before an export finds them missing, and `media.found` brings each back under the id the clips have: by the name in the opened folders, when one file has it and the clips say how long it is, or from `path`. It has to fit: a video for a video, a picture or a 3D model for a picture, a file with sound for a sound, and as long as the clips say, unless `over`. Then the old clips play it, and no step is made for it.

**Names.** Windows refuses `< > : " / \ | ? *`, a point or a space at the end, and whole names such as `NUL` or `COM1` with any ending. Such a letter becomes `_`, the end is cut, and a kept name gets `_` before it. Two names that differ only in the case of their letters are one name there, so the second becomes `take (2).mp4`.

**Where a file may be.** In a folder the person opened (`--folder` of the server, or opened from the editor), or among the project's own copies. The server follows a path to where it really is before it compares, so a link inside an opened folder that leads out of it is outside. An agent can't open a folder.

**Facts.** The server reads them with `ffprobe` of FFmpeg: kind, length, picture size as shown (a turned phone video is tall), frames a second, audio tracks. A 3D model (.glb) needs no ffprobe and has no length; what is in it is read when a message asks (`server/model-file.js`). Without ffprobe the caller sends `duration` (and `width`, `height`). The server fills them into the calls that ask for them (`agent/wants.txt`: `place` and `transform` get `kind`, `length`, `width`, `height`), so `"fill":true` needs nothing more.

**The bin** is `<project>/kept/media.json`: `{"files":[{"id","name","path","kind","copied","duration","width","height","fps","audio","bytes","words"}]}`. Every message gets it as `"kept"` and gives it back as a value `"kept"` (`contracts/features.md`, "What a package keeps outside the project"). It is not part of a step: bringing a file in is not undone by undo.

## What is held by a test

| Behaviour | Test |
|---|---|
| An id from the name, facts kept, a picture without a length | `media_tests` "a file gets an id from its name" |
| The same file once, two files with one name | `media_tests` "the same file is not put in twice" |
| Names Windows refuses | `media_tests` "a name Windows refuses" |
| The list, missing files with their clips | `media_tests` "the list says what a file is" |
| A clip's file, renaming, a file that clips play stays | `media_tests` "the file of a clip" |
| A file found again is the same recording | `media_tests` "a file found again" |
| The files of an old project: named, brought back under their ids, only ones that fit | `media_tests` "files that only the clips know"; `server/tests/media.test.mjs` "an old project" |
| Words: checked, in order, given back; another recording's; what is said as lines | `media_tests` "the words of a recording", "what is said reads as lines" |
| Paths: outside the folders, `..`, a link that leads out, the project's text | `server/tests/media.test.mjs` "a path leads to a file" |
| ffprobe's answer: video, turned, picture, sound with a cover | the same file, "what ffprobe says" |
| An agent brings a file in; `fill` and the length of the file; no ffprobe | the same file, "an agent brings a file in" |
| A copy, missing and found again, removal | the same file, "a copy with the project" |
| Words kept beside the project, captions of a clip without sending them, the export's check | the same file, "the words of a recording" |
| Two agents at once | the same file, "two agents bring in files of one name" |
| A page sends a file, brings one in from a folder; everybody hears of it | the same file, "a page sends a file" |
| A copy whose file is refused goes again | the same file, "a copy for a file that is not taken" |
| Bytes in parts, a changed file, opened folders | `server/tests/media-http.test.mjs` |

## What waits

| What | Why |
|---|---|
| A caption call gets all the words of its file; only those the clip plays would do | The journal holds the call: worth it for long recordings |
| Hearing the words: a program outside does it and sends them with `media.words` | No such program is part of the server yet |
| Parts of a recording, links, sounds and music from outside | After the above |
