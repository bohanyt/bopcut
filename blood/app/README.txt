bopcut-next: a trial build of the new editor

START
  Windows: take the whole folder out of the zip file, then open bopcut.exe.
           "Open the editor.cmd" opens it in your browser instead: a black window shows for a moment and closes by
           itself.
           If nothing happens, open a command prompt in this folder and run:
             app\node.exe app\start.js --here
  Linux:   sh open-the-editor.sh

  In a browser Chrome or Edge is best.

STOP
  Windows: close the window. Opened in the browser: right-click the pink icon near the clock, then Stop.
  Linux:   Ctrl+C.

WHERE THINGS ARE
  Windows: %LOCALAPPDATA%\bopcut-next
  Linux:   ~/.local/share/bopcut-next
  Projects, the log (log.txt) and the tools that were fetched.
  Set BOPCUT_NEXT_DATA to another folder to keep it there.

REMOVE
  Windows: stop it, then delete this folder. Your projects stay where they are, see above.
           Delete that folder too when you want them gone for good.
  Linux:   sh remove-the-editor.sh
           It asks about your projects, and keeps them unless you say otherwise.

  It never changes the projects of the present bopcut. The first page shows those that are not here yet, and one
  press brings one here. To see what would come over, or to copy all of them:
    app\node.exe app\start.js --takeover --from FOLDER_OF_THE_OTHER_WORKSPACE
  Add --do all to copy them. Later --again all brings each that changed there since, beside the one that is here.

FFMPEG AND YT-DLP
  Taken from this computer when they are there. On Windows a missing one is downloaded from its makers, about 130 MB for
  both, and only when you agree. The editor asks when something needs it. Without them you can still edit and export:
  stills, some kinds of files and links wait.

AGENTS
  Press "Let an AI edit too" on the first page: it has all that an agent needs. By hand:
  Model Context Protocol over HTTP, at the address in your browser with /agent/mcp behind it.

LICENCES
  versions\...\notices
