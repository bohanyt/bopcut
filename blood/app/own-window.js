// The window of the editor on Windows, `bopcut.exe` with what it needs beside it. It lies beside the starter, where the
// shortcuts lead, and every version brings the one that belongs to it in its folder `window`. When a version runs, its
// window takes the place of the one that is there: after an update, and after the way back too.
//
// Windows lets nobody write over a program that runs, but gives it another name: the window that is open goes on with its
// old files until it is closed (window/README.md). They stay until the next
// start that came up.

import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { madeIn } from "./shelf.js";

/** What a window is made of. Nothing else of a version ever gets out of its folder. */
const PART = /^window\/(bopcut\.exe|bopcut\.exe\.config|[A-Za-z0-9.]+\.dll)$/;
/** What the files of a window that is still open are called. */
const OLD = [".old", ".old2", ".old3"];
const sumOf = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** Deletes a file that may be in use. Answers whether it is gone. */
function gone(path) {
	try {
		if (existsSync(path)) unlinkSync(path);
		return true;
	} catch {
		return false;
	}
}

/** Puts the window of version `id` beside the starter. Answers whether another one is there now. */
export function putWindow(shelf, id) {
	const files = Object.entries(madeIn(shelf.at(id))?.files ?? {}).flatMap(([path, [, sum]]) => (PART.test(path) ? [{ from: shelf.at(id, path), to: join(shelf.home, path.slice("window/".length)), sum }] : []));
	if (!files.some(({ to }) => to.endsWith("bopcut.exe"))) return false;
	// Forwards and back while the same window is open: it still has its files under the first of these names.
	const aside = new Map(files.map(({ to }) => [to, OLD.map((end) => `${to}${end}`).filter(gone)[0]]));
	const other = files.filter(({ to, sum }) => !existsSync(to) || sumOf(to) !== sum);
	if (!other.length || !other.every(({ to }) => aside.get(to) && gone(`${to}.new`))) return false;
	const done = [];
	try {
		for (const { from, to, sum } of other) {
			copyFileSync(from, `${to}.new`);
			// It is on the disk before it gets its name, also when the power fails.
			const file = openSync(`${to}.new`, "r+");
			try {
				fsyncSync(file);
			} finally {
				closeSync(file);
			}
			if (sumOf(`${to}.new`) !== sum) throw Error(`${to}.new is not the one of the list`);
		}
		for (const { to } of other) {
			const had = existsSync(to);
			if (had) renameSync(to, aside.get(to));
			done.push({ to, had });
			renameSync(`${to}.new`, to);
		}
	} catch (error) {
		// All of them or none: they belong together.
		for (const { to, had } of done.reverse()) {
			gone(to);
			if (had) renameSync(aside.get(to), to);
		}
		for (const { to } of other) gone(`${to}.new`);
		throw error;
	}
	return true;
}
