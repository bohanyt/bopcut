# The window of the editor on Windows

`bopcut.exe` opens the editor as a program with a window of its own. It is thin on purpose: it starts the editor that lies beside it (`app\node.exe app\start.js --here`) without a console, shows its page with the WebView2 that Windows 10 and 11 have, and ends the editor when the window is closed. All that is the editor comes from the page and the server, so an update of the editor rarely needs another `bopcut.exe`.

| File | What it does |
|---|---|
| `Program.cs` | One window for each folder of projects: a second start brings the first to the front. Without WebView2 the editor opens in the browser |
| `Editor.cs` | Starts and ends the editor. One that runs already with the same projects is shown and not ended |
| `MainWindow.cs` | The window: what the page may do, where links go, what the browser's own keys and menus do not |
| `Saving.cs` | Files that leave the editor: downloads, and Windows' own window to save an export in, which gives the page a real file. Over a film from before it is one beside it, which takes its place when it is whole |
| `Closing.cs` | Closing loses nothing: what goes on in the page is waited for, or the person is asked |
| `Where.cs` | Tells the page where a file lies that the person dropped or chose, which a browser does not |
| `Waiting.cs` | What is seen until the page is there, and when it does not come |
| `Place.cs` | Where the window was, and full screen |
| `Native.cs` | What Windows has and .NET does not say |

**It is built** by `sh app/window/build.sh OUT` with the compiler of the .NET SDK, for the .NET Framework 4.8 that every Windows 10 and 11 has: nothing is installed for it. `build.sh` pins the WebView2 library by its sum. `pack.mjs --window OUT` puts it into the packed folder.

**It keeps** in the editor's data folder: `window` (what the browser keeps for the page), `window-place.txt`, `window-saved-in.txt` with the folder of the last export, `window-exports.txt` with the files of exports that go on, so that one that is cut off leaves no empty file (one on a disk that is not there is tried again for a month), and `window-log.txt` with what went wrong in the window itself. The editor's own log is `log.txt`.

**An update never replaces it.** Shortcuts lead to the `bopcut.exe` beside the folder `app`, which only a setup writes. Every version has its own in `versions/ID/window`: when that of the version that runs is another one, the first starts it with `--home` and ends. When it is missing or broken, the first is the window. So whenever the power fails, what the shortcut leads to is whole.
