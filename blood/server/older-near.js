// Where the editor before this one is when nothing on the computer says so: its installer writes its folder down, and
// whoever runs it out of a clone of its repository did not use that. Then
//
// - it may run right now: it answers on this computer, at the port it starts on or one of the next ten, and names the
//   folder of its agents' files, which is that of its data too where nobody chose another (its own "script/start-local.mjs").
//   It is only asked what it is and for its list of packs: neither writes anything there.
// - or its folder lies where people put such things: a few folders deep in their own, or at the top of the disk.
//
// Nobody waits for this (older.js), and nothing outside of this computer is asked.

import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, parse } from "node:path";

const PORTS = Array.from({ length: 11 }, (_, n) => 3000 + n);
/** So many milliseconds a program has to say what it is: one that runs does so at once. */
const PATIENCE = 4000;
/** And that editor to name its folder: what answers that is loaded when somebody asks for the first time, which takes seconds on a slow disk. */
const LOADS = 15000;
/** The most folders that are looked into. */
const MOST = 3000;
/** Folders of the computer and its programs, those that others fill, and those whose owner would be asked first on a Mac. */
const NEVER = /^([.$].*|node_modules|AppData|Application Data|Library|Applications|Downloads|Windows|Windows\.old|Program Files.*|ProgramData|Recovery|System Volume Information|PerfLogs|Users)$/i;
const ASKED_ON_MAC = /^(Desktop|Documents|Movies|Music|Pictures)$/;
const slashes = (path) => path.replaceAll("\\", "/").replace(/(?<=.)\/+$/, "");
const isFolder = (path) => stat(path).then((about) => about.isDirectory(), () => false);

/** The folders that editors of before name that run on this computer now. */
export async function runningOn(ports = PORTS) {
	const all = await Promise.all(
		ports.map(async (port) => {
			const ask = async (path, patience) => {
				const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: "error", signal: AbortSignal.timeout(patience) });
				if (!response.ok) throw Error(String(response.status));
				return response.text();
			};
			try {
				if (JSON.parse(await ask("/api/health", PATIENCE))?.app !== "bopcut") return null;
				const { dir } = JSON.parse(await ask("/api/agent/cli/packs", LOADS));
				// On another computer it would be somebody else's.
				return typeof dir === "string" && isAbsolute(dir) && !/^[\\/]{2}/.test(dir) ? dirname(slashes(dir)) : null;
			} catch {
				// Nothing there, or another program.
				return null;
			}
		}),
	);
	return [...new Set(all.filter(Boolean))];
}

/** The folders of its program in `roots`, `[{ folder, deep }]`, up to `deep` folders below each: what lies less deep first. */
export async function lyingIn(roots, most = MOST) {
	const out = new Set();
	const seen = new Set();
	let left = most;
	let level = roots;
	while (level.length) {
		const next = [];
		for (const { folder, deep } of level) {
			for (const one of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
				if (!one.isDirectory() || NEVER.test(one.name) || (process.platform === "darwin" && ASKED_ON_MAC.test(one.name))) continue;
				const path = `${slashes(folder).replace(/\/$/, "")}/${one.name}`;
				if (seen.has(path)) continue;
				seen.add(path);
				if (left <= 0) return [...out];
				left -= 1;
				if (await isFolder(`${path}/apps/web`)) out.add(path);
				else if (deep > 1) next.push({ folder: path, deep: deep - 1 });
			}
		}
		level = next;
	}
	return [...out];
}

/** Where to look: the person's own folder, and on Windows the top of the disks that it and `data` lie on. */
export function rootsOf(data, home = homedir()) {
	const disks = process.platform === "win32" ? [...new Set([data, home].map((path) => parse(path).root.toUpperCase()))] : [];
	return [{ folder: slashes(home), deep: 3 }, ...disks.map((folder) => ({ folder, deep: 2 }))];
}

/** What `Older` asks: who runs, and with `isLost`, when it knows of none, where one lies. */
export async function nearby({ data, home, port, isLost }) {
	const running = await runningOn(port > 0 ? [port, ...PORTS] : PORTS);
	return running.length || !isLost ? running : lyingIn(rootsOf(data, home));
}
