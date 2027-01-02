# The editor without a server keeps a person's work

Opened as files of a website, the page has no server to keep a project. Here the browser does: the open project with its videos, sounds, pictures, 3D models and fonts is there after a reload and after the browser was closed.

With a server none of this is loaded. `main.js` asks two things: the address names no project of a server (`?shared=`, `?project=`), and the page did not come with the header `Server-Timing: editor`, which the editor's server sends (`app/pages.js`).

| File | What it does |
|---|---|
| `removed.js` | What was thrown away here: projects, styles and curves. They come back for 30 days, as with a server |
| `store.js` | The projects in the browser's files: saves, files, list, delete, one page at a time. Knows nothing of the page |
| `worker.js` | Runs `store.js` and `bundle.js` beside the page |
| `keep.js` | When something is saved, what is opened, what the person is told |
| `front.js` | The first page (`app/home.html`) as a page of a website: the list, and a video that is dropped there |
| `ask.js`, `says.js` | How the page asks the worker, and the sentences both pages say |
| `cards.js`, `cards.css` | The cards in the corner |
| `bundle.js`, `sum.js` | A project as one file, and its sums |

## Why the origin private file system

- **Large files.** A video is copied 4 MB at a time, and afterwards the page reads it by its parts, as from a disk. In IndexedDB a file goes in whole, in one transaction: there is no progress, no stop, and a full disk is known only at the end.
- **A save that is on the disk is told apart from one that is not.** A worker writes with `createSyncAccessHandle` and `flush`. Every browser of the last years has that; `createWritable` came to Safari late.
- **localStorage** is too small. It is used for one thing: what was not saved yet in the last moment of a page, because it is written at once.
- Not the person's own file: a page may not open it again by itself after a reload. So a video takes its space a second time.

## What is kept, and when

- **A save** is a new file each time, `save-12`: a sum, a line about the project, the list of its files, its text. The one before it goes only when the new one is on the disk, and one of the older ones always stays. A save that was cut off is known by its length and its sum; the one before it opens, and that is said.
- **When:** half a second after the last change, and at the latest five seconds after the first. Never during a drag. At once when the page is hidden. To read a long project takes time from the page, so the waits are 50 and 200 times as long as that: a fiftieth of the time at most.
- **The page goes** (reload, close) before that: the project goes to localStorage at once, and the next page puts it into the store (`late.js`). That page is often there before the old one has let go of the project, so it waits two seconds for it, and what was put aside goes only when the store has it or something newer. It is read before the interface ends the editor, which happens with the same event, and the store never takes an empty text in place of a project. When it is too large for that, or a file is still being copied, the browser asks before it closes.
- **A file** is copied as soon as it comes in, one after another. Until it is whole it is missing after a reload. The same file, imported again, takes its place, and so does one the person chooses for it with "Relink…".
- **`navigator.storage.persist()`** is asked with the first change. With a no the browser may clear the projects away when the disk gets full, and the words beside the list say so.
- **Two tabs:** a Web Lock per project, held by the worker as long as the tab lives. The second tab says that the project is open elsewhere.

| Rule | Its test |
|---|---|
| Wherever the computer stops, a whole project is there, and never an older one than the last that was answered | `tests/store.test.mjs`: a stop at every single change of the disk, half-way through each |
| The browser killed during saves of 3,000 clips | `check/subjects/kept.mjs` |
| Reload right after an edit; the browser closed and started again; the video plays, is shown and is exported | the same |
| Two tabs, a save that was cut off, a full browser, one that keeps nothing | the same |
| Saving makes neither editing nor playing slower | the same: with and without, in turns in one browser |
| What the page asks of the worker reaches the store as it was meant | `tests/worker.test.mjs` |
| A new person on the website; fonts; the picture in the list | `check/subjects/visitor.mjs` |
| A file of 1 GB: how long, what is said, and the browser dying before it is whole | `check/subjects/large.mjs` |
| Saving in Firefox | `check/subjects/firefox.mjs` |
| List, other name, delete that asks, file there and back, links | `check/subjects/kept-list.mjs` |
| The file opens in the installed version, and its files open here | `tests/bundle.test.mjs` with `CORE_WASM`, and `kept-list` |

## The first page

A video that is dropped on `app/home.html` is kept first, as a project with files and an empty text, and then the editor opens it with `?here=`. The editor sees that nobody has worked on it yet and puts the files on the timeline (`toPlace` in `keep.js`). So the file is copied once, and a reload has it once. A link is answered with one sentence; nothing asks for tools of others.

What needs the editor's own server says "… in the installed version" and starts nothing: links, captions from speech, cutting out, separating a voice, a voice from text, the rules for the AI and earlier versions (`APART` in `needs.js`, `serverOnly` in `projects.js`).

`app/pack-web.mjs` makes the folder for a website. `check/subjects/visitor.mjs` goes through it as a new person: first page, drop, link, cut, export, and the same under a path.

## What can still be lost

- What was done in the last five seconds, when the browser or the computer dies without a word. A reload or a closed tab loses nothing.
- A video that was still being copied then. The project has its place, and the page says which file to import again.
- Everything, when the person clears the browser's data, when a private window closes, or when a browser that gave no promise clears up a full disk. The page can't stop that, and can't know whether its window is a private one: Chrome doesn't say. So the words are there for everybody, with the first file and beside the list.
- Undo does not go back past a reload.

## A large file, and Firefox

- **A video of 1.04 GB** on a machine of GitHub: safe after 5 to 7 seconds from the first page, which counts and then opens the editor; safe after 8 to 9 seconds in the editor, where it can be used at once and a card counts. The project is open again a quarter of a second after a reload.
- **Firefox 144** (Linux, without a graphics card): all of the saving works, with the reload right after an edit, the closed browser and the second tab. There is no WebGPU in it, so texts and effects don't show and there is no export; the page says that over the preview. Not tried: project files, a full disk, Firefox on Windows, Safari.

## Fonts and pictures

- **Fonts:** `web/font-names.js` reads family, weight and slant out of a .ttf, .otf or .woff; `server/tests/font-file.test.mjs` holds it to the server's reader. A .woff2 is packed in a way a page can't open: it goes by the name of its file, as an ordinary weight. The browser has to read the letters of each, or it does not come in.
- **The picture of a project** is drawn as with a server (`web/project-picture.js`), once nobody has touched the page for ten seconds (three for the first one of a visit), and lies beside the saves as `picture-<save>`. When it can't be kept, nothing is said: the list shows an empty frame.

## A project as one file

It is the `.bopcut` of the installed version (`server/bundle.js` says what is in it), so each opens the files of the other. Nothing large goes through memory: what is made is a `Blob` out of the stored files, and what is opened stays in the person's own file until it is copied. The sums are worked out in pieces (`sum.js`), as `crypto.subtle` wants all of a file at once.

- Each file gets an id of its own, because the installed version never replaces a project it has.
- What came with a file and is of no use here (words of recordings, what packages keep) stays in `beside/` and goes back into the next file.
- A file of the editor before this one opens in the installed version only, and the page says so.
- A name whose ending the installed version doesn't know gets one it does.
