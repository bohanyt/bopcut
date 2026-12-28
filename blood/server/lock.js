// One server at a time writes a project's folder. Two would each keep their own log in memory and
// write over each other's file: steps would be lost. So a server takes the folder's lock before it
// reads the project, and lets go of it when it closes the project.
//
// The lock is a file in the folder, `lock-<n>`: who holds it (process, computer, since when). A lock
// that is let go is renamed to `lock-<n>.free`. The newest number counts.
//
// Taking it never asks "is there a lock?" and then writes: two servers could both hear "no". The
// next number's file is made with a call that fails when the file is there, so of two that try at
// once one makes it. Who made a file looks again: it holds the lock only when its number is the
// newest. A number is never used twice while a newer one is in the folder, so a server that looked
// at the folder long ago and writes its file late finds a newer one and gives way.
//
// A lock whose process is gone is taken over the same way: the next number. Whether a process is
// gone is asked of the system, by its number, on this computer only. A holder on another computer
// can't be asked, and keeps the lock until its file is removed by hand.

import { hostname } from "node:os";
import { Refusal } from "./refusal.js";

const NAME = /^lock-(\d+)(\.free)?$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The locks this process holds, so that it can tell its own from one a process before it left. */
const held = new Set();

/** Who takes locks here: this process. A check puts servers of its own making in its place. */
export const thisProcess = {
	pid: process.pid,
	host: hostname(),
	/** Whether a process of this computer is there. */
	alive(pid) {
		try {
			process.kill(pid, 0);
			return true;
		} catch (error) {
			// It is there and belongs to somebody else.
			return error.code === "EPERM";
		}
	},
};

async function locksIn(disk, folder) {
	const out = [];
	for (const name of await disk.list(folder)) {
		const found = NAME.exec(name);
		if (found) out.push({ name, n: Number(found[1]), free: Boolean(found[2]) });
	}
	return out.sort((a, b) => a.n - b.n);
}

/** Null when the file is not whole: its maker stopped half-way, or is writing it right now. */
async function holderOf(disk, path) {
	try {
		const holder = JSON.parse(decoder.decode(await disk.read(path)));
		return holder && typeof holder === "object" && Number.isInteger(holder.pid) ? holder : null;
	} catch {
		return null;
	}
}

function isThere(holder, owner) {
	if (holder.host !== owner.host) return true;
	if (holder.pid === owner.pid) return held.has(holder.token);
	return owner.alive(holder.pid);
}

function whoHolds(holder, owner, name) {
	const where = holder.host === owner.host ? "on this computer" : `on the computer "${holder.host}"`;
	const since = typeof holder.since === "string" ? `, since ${holder.since.slice(0, 16).replace("T", " ")}` : "";
	return `Another server has this project open (process ${holder.pid} ${where}${since}). Only one at a time writes a project. If that server is gone, delete the file ${name} in the project's folder.`;
}

export class Lock {
	constructor(disk, folder, n, token) {
		this.disk = disk;
		this.folder = folder;
		this.n = n;
		this.token = token;
		this.name = `lock-${n}`;
	}

	/**
	 * Takes the lock of a folder, or refuses with kind "elsewhere" and who holds it. `owner` is who
	 * asks: `{ pid, host, alive(pid) }`.
	 */
	static async take(folder, { disk, owner = thisProcess }) {
		for (let round = 0; round < 6; round += 1) {
			const newest = (await locksIn(disk, folder)).at(-1);
			if (newest && !newest.free) {
				const holder = await holderOf(disk, `${folder}/${newest.name}`);
				if (holder && isThere(holder, owner)) throw new Refusal("elsewhere", whoHolds(holder, owner, newest.name));
			}
			const n = (newest?.n ?? 0) + 1;
			const token = `${owner.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
			const mine = { v: 1, pid: owner.pid, host: owner.host, since: new Date().toISOString(), token };
			// Known as held before the file is there: another project of this process may look at once.
			held.add(token);
			let made = false;
			try {
				made = await disk.create(`${folder}/lock-${n}`, encoder.encode(`${JSON.stringify(mine)}\n`));
			} finally {
				if (!made) held.delete(token);
			}
			// Somebody was first with this number: look again at who holds it now.
			if (!made) continue;
			const now = await locksIn(disk, folder);
			if (now.at(-1)?.n !== n) {
				// A newer one is there: this file came from an old look at the folder.
				held.delete(token);
				await disk.remove(`${folder}/lock-${n}`).catch(() => {});
				continue;
			}
			for (const old of now) if (old.n < n) await disk.remove(`${folder}/${old.name}`).catch(() => {});
			return new Lock(disk, folder, n, token);
		}
		throw new Refusal("elsewhere", "Other servers are opening this project right now. Only one at a time writes a project.");
	}

	/** Lets go of the lock. When that can't be written, the lock stays, and is taken over when this process is gone. */
	async free() {
		if (!held.delete(this.token)) return;
		try {
			await this.disk.rename(`${this.folder}/${this.name}`, `${this.folder}/${this.name}.free`);
		} catch {
			// The process that comes next finds this one gone, or is told who held the lock.
		}
	}
}
