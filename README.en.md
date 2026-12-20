[Read in Indonesian](README.md)

<h1><picture><source media="(prefers-color-scheme: dark)" srcset="apps/web/public/logos/bopcut/lockup-dark.svg"><img src="apps/web/public/logos/bopcut/lockup.svg" alt="bopcut" height="72"></picture></h1>

**A free video editor that runs on your own computer, where an AI can edit on the same timeline as you.**

It works like the editors you know: drop in your videos, cut, add text and music, export. If you want help, connect an AI and tell it what to change. You see its edits appear on your timeline, and one Undo takes them back.

You don't need an AI to use it. You don't need an account either, there is no watermark, and your videos stay on your computer.

<p align="center"><img src="docs/readme/hero.gif" alt="A short vertical video with captions plays in the editor, with its clips, text and music on the timeline" width="760"></p>

## Install

On Windows 10 or 11:

1. Download [**install-bopcut.cmd**](https://github.com/bohanyt/bopcut/releases/download/installer-windows/install-bopcut.cmd) and double-click it. Windows warns about files from the internet: choose **More info**, then **Run anyway**.
2. Wait a few minutes while it downloads about 300 MB. Afterwards it takes about 400 MB of disk.
3. bopcut opens in your browser. Next time, double-click the **bopcut** shortcut on your desktop.

Keep the small bopcut window open while you edit. That window is the program; closing it stops bopcut.

Would you rather paste one line into PowerShell? This does the same:

```
irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/install.ps1 | iex
```

On macOS or Linux, [install it by hand](docs/setup.md#by-hand-windows-macos-linux). It takes four steps.

**To remove it,** open Windows **Settings > Apps**, find bopcut and choose **Uninstall**. It shows what goes away and how big it is, and keeps your projects unless you say otherwise. [More about installing and removing](docs/setup.md)

## Your first video

1. Press **New project** and drag a video from your computer onto the timeline.
2. Press **Space** to play. Where you want a cut, press **S**. Click the part you don't want and press **Delete**.
3. Click the clip and press **Make captions…** at the top of the panel on the right. The words appear as they are spoken.
4. Add a title from **Text > Templates**, or music from **Sounds**.
5. Press **Export**. bopcut first tells you if a word is cut off, a gap is left or text runs out of the picture.

## What is different here

### You don't have to learn a new editor

Changing editors usually means starting over: where the buttons are, what things are called, which key does what. Here it is the other way round, and bopcut adapts to you.

Click the gear at the top right, open **Editor style**, and pick the one you used before: **Premiere Pro, After Effects, Filmora or CapCut**. The panels, the names and the shortcuts change with it, so your hands already know the way. Never edited before? Leave it on the **bopcut** style.

### The AI works on your timeline, not instead of you

<p align="center"><img src="docs/readme/ai.gif" alt="You ask your AI for captions and smoother cuts, the changes appear on the timeline, and one Undo takes them back" width="760"></p>

Many AI tools hand you a finished video to take or leave. Here the AI puts ordinary clips, captions and transitions on the timeline, and you can change every one of them.

- Each change it makes is **one Undo**.
- What **you** changed by hand stays yours. The AI can't overwrite it unless you allow it.
- Point at a moment or draw a box on the picture and leave a note, such as "this title is too big". The AI reads it, fixes it and answers.
- When it is unsure of an edit, it asks you to **Keep** or **Reject** it.

### Find a moment by what was said

<p align="center"><img src="docs/readme/moments.gif" alt="Searching a word in a long recording and adding only that passage to the timeline" width="760"></p>

Have a recording of an hour or three? Search for a word somebody said, listen, and put only those seconds on the timeline. From a link, only the part you ask for is downloaded, not the whole stream.

### 3D on a normal timeline

<p align="center"><img src="docs/readme/text3d.gif" alt="A flat title becomes gold 3D letters that turn" width="760"></p>

Turn a title into solid letters with one switch, or drop in a 3D model and give it a camera, lights and movement. They are clips like any other.

### The small things

- **An export that stops can go on.** If your laptop shuts down halfway, the next export continues from there instead of starting over. An export also leaves room for your other programs.
- **Credits are kept for you.** Sounds and pictures from free libraries remember who made them, and the lines for your description are ready after the export.
- **Projects are plain folders** on your disk. Copy one and you have a backup.
- The editor speaks **English and Indonesian**.

[See everything it can do](docs/features.md): green screen, masks, speed ramps, multicam, motion tracking, colour, noise reduction and more.

## Connect your AI

Any app that speaks MCP can join: a command-line agent, an AI code editor, or a chat app on your computer. bopcut does not come with an AI and does not sell one; you use the one you already have.

1. Start bopcut.
2. Add it to your AI app as an MCP server with this address: `http://127.0.0.1:3000/api/mcp`
3. Open your project in bopcut and say what you want, for example: *"Cut the silences in my open bopcut project and add captions."*

**Setup** on the home page shows whether it is connected. With an agent that works in folders, you can also open the bopcut folder and say: *read `AGENTS.md`, then help me make a video from these files.* [More for agents](AGENT.md)

## Good to know

- bopcut is young and changes almost every day. It updates itself when you start it.
- Use it in Chrome or Edge on a computer. It opens on a phone too, but that is still rough.
- It is for editing. For composing music or modelling in 3D, use a program made for that and bring the result in.
- Something confusing, broken or missing? [Tell us](https://bopcut.artiberarti.com/), or use the feedback icon at the top right of the editor.

## For developers

- [GOAL.md](GOAL.md): where this is going, and what gets built first.
- [AGENTS.md](AGENTS.md) and [AGENT.md](AGENT.md): rules for changing the code, and the guide for agents that edit videos.
- [Setup](docs/setup.md): updates, where data is kept, settings, and optional tools such as Blender or a voice of your own.
- [CONTRIBUTING](.github/CONTRIBUTING.md), [SECURITY](.github/SECURITY.md) and the [glossary of Indonesian terms](docs/glossary-id.md).

## Thanks

bopcut is built on **OpenCut (classic)** by the [OpenCut](https://github.com/opencut-app/opencut-classic) team. The editor underneath is their work; their README is kept [here](docs/opencut-original-readme.md). Like OpenCut, bopcut is free under the MIT license: see [LICENSE](LICENSE).

The night views of Earth in the pictures above are from NASA.
