// Where a person's projects are, and the copy of the editor that has them open.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const NAME = "bopcut-next";
export const HERE = "127.0.0.1";
/** Not a port of the other editor or of its checks (3000 on, 3117 to 3190, 3773). */
export const PORTS = Array.from({ length: 30 }, (_, i) => 4870 + i);

/** Where this person's data is. */
export function dataFolder(asked, env = process.env) {
	const own = asked || env.BOPCUT_NEXT_DATA;
	if (own) return resolve(own);
	return join(process.platform === "win32" && env.LOCALAPPDATA ? env.LOCALAPPDATA : env.XDG_DATA_HOME || join(homedir(), ".local", "share"), NAME);
}

/** The port of the last start, 0 before the first. */
export function lastPort(data) {
	try {
		const port = Number(readFileSync(join(data, "port"), "utf8"));
		return port > 0 && port < 65536 ? port : 0;
	} catch {
		return 0;
	}
}

/**
 * The copy that has the same data open: `{ at, process }`, or null. The last one to start wrote its port into the
 * folder; `mark` is `markOf(data)`.
 */
export async function running(data, mark) {
	const port = lastPort(data);
	return port ? editorAt(port, mark) : null;
}

/** The copy with the data of `mark` at a port: `{ at, process }`, or null. */
export async function editorAt(port, mark) {
	try {
		const said = await (await fetch(`http://${HERE}:${port}/alive`, { signal: AbortSignal.timeout(1000) })).json();
		return said.editor === NAME && said.mark === mark ? { at: `http://${HERE}:${port}`, process: said.process } : null;
	} catch {
		// Nobody is there, or another program.
		return null;
	}
}
