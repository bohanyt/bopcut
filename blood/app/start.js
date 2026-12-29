// What a shortcut or "Open the editor.cmd" runs on Windows: it starts the editor (app.js) without a window of its own,
// and ends. An icon near the clock stands for the editor then (tray.js).
//
//   node app/start.js            starts it, or opens the browser at the one that runs
//   node app/start.js --stop     ends the one that runs, and waits until it is gone
//
// Node.js is a program for a console, so Windows gives it a window for as long as this file runs. A shortcut opens that
// one minimized.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { markOf } from "../server/alone.js";
import { dataFolder, running } from "./place.js";

/** How long an end is waited for, in milliseconds. */
const PATIENCE = 10000;

/** Every step of a project is on the disk since it was answered, so nothing is lost when it is ended. */
async function stop() {
	const data = dataFolder();
	if (!existsSync(data)) return;
	const mark = markOf(data);
	const one = await running(data, mark);
	if (!one) return;
	process.kill(one.process);
	for (const until = Date.now() + PATIENCE; await running(data, mark); await new Promise((done) => setTimeout(done, 100))) if (Date.now() > until) throw Error("The editor does not end");
}

if (process.argv.includes("--stop")) await stop();
else spawn(process.execPath, [fileURLToPath(new URL("./app.js", import.meta.url)), "--icon"], { detached: true, windowsHide: true, stdio: "ignore" }).unref();
