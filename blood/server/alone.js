// One server at a time has a folder of projects, however many are started and in whichever moment.
//
// The guard is a name of the system, not a file: a pipe on Windows, a socket without a file on Linux. Of two that ask at
// once one gets it, and it is gone with its process, also when that was ended without a word, as Windows does it at
// every shutdown. A file with the number of a process would stay behind then, and after the next start of the computer
// that number may be somebody else's.
//
// Who has the guard knows of every lock in the folder that names a process of this computer (lock.js) that nobody
// holds it any more: `owner` says so.

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer } from "node:net";
import { thisProcess } from "./lock.js";

/** The same for every way to write the path of a folder that is there. */
export function markOf(folder) {
	const real = realpathSync.native(folder);
	return createHash("sha256").update(process.platform === "win32" ? real.toLowerCase() : real).digest("hex").slice(0, 32);
}

/**
 * Takes `folder` for this process. Answers null when another server has it, else `{ owner, letGo() }`: `owner` is for
 * `startRooms`. `what` names another thing than the projects that one process at a time has there. Where the system has no such names (neither Windows nor Linux) only the locks of the projects guard them.
 */
export function alone(folder, what = "") {
	const name = `bopcut-next-${markOf(folder)}${what && `-${what}`}`;
	const at = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : process.platform === "linux" ? `\0${name}` : null;
	if (!at) return Promise.resolve({ owner: undefined, letGo: async () => {} });
	return new Promise((done, fail) => {
		// Nobody has anything to say to it.
		const guard = createServer((caller) => caller.destroy());
		guard.once("error", (error) => (error.code === "EADDRINUSE" || error.code === "EACCES" ? done(null) : fail(error)));
		guard.listen(at, () => {
			guard.unref();
			done({ owner: { ...thisProcess, alive: () => false }, letGo: () => new Promise((over) => guard.close(over)) });
		});
	});
}
