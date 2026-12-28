// What the checks of the server start from. The module is the one the host's checks use: the
// stand-in, or with CORE_WASM the module of the checks.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { makeHost } from "../../web/host/tests/setup.mjs";
import { directLink } from "../link.js";
import { Rooms } from "../room.js";
import { Seat } from "../seat.js";
import { makeProject as storeProject } from "../store.js";

export { REAL, makeHost, trapNext } from "../../web/host/tests/setup.mjs";

const probe = makeHost();
export const BUILD = probe.build;
probe.dispose();

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** What a check asks for after itself runs in the order it was asked for, and the servers have to close first: the folders go when all checks of the file are over. */
const roots = [];
after(() => Promise.all(roots.map((root) => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))));

/** A folder for the projects of one check. */
export async function tempRoot() {
	const root = (await mkdtemp(join(tmpdir(), "steps-"))).replaceAll("\\", "/");
	roots.push(root);
	return root;
}

export const newProject = (root, id, text) => storeProject(`${root}/${id}`, encoder.encode(text));

let servers = 0;
const living = new Map();

/**
 * Every `Rooms` of a check is a server of its own: it holds the folders' locks under a process
 * number of its own, and is gone when its disk says that it stopped (faulty-disk.mjs).
 */
function ownerFor(disk) {
	servers += 1;
	const pid = 900000 + servers;
	living.set(pid, () => !disk?.state?.dead);
	return { pid, host: "check", alive: (other) => living.get(other)?.() ?? false };
}

/** Rooms with no timer of their own unless a check asks for one, and short waits. */
export function makeRooms(root, options = {}) {
	return new Rooms({
		root,
		makeHost: () => makeHost({ checkpointAfter: 0 }),
		build: BUILD,
		owner: ownerFor(options.disk),
		saveAfter: null,
		closeAfter: null,
		retry: [3, 6, 12],
		...options,
	});
}

/** A writer at the project `id`. What it is told is in `seat.tells`. */
export function makeSeat(rooms, id, writer, { link, mode = "forced", ...more } = {}) {
	const tells = [];
	const seat = new Seat({
		host: makeHost(),
		link: link ?? directLink(rooms, id),
		writer,
		mode,
		retry: [2, 4, 8],
		onTell: (told) => tells.push(told),
		...more,
	});
	seat.tells = tells;
	return seat;
}

/**
 * A host's project as the server stores it: with the length worked out. Two hosts with the same
 * clips have this text in common also when one of them opened the file before it got longer.
 */
export const textOf = (host) => decoder.decode(host.save({ length: true }).text);

export const fileText = async (root, id) => decoder.decode(await readFile(`${root}/${id}/project.json`));

export const tick = () => new Promise((resolve) => setImmediate(resolve));
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `check()` holds, looking again every few milliseconds. */
export async function until(check, what, limit = 10000) {
	const start = Date.now();
	while (!(await check())) {
		if (Date.now() - start > limit) throw Error(`waited too long for ${what}`);
		await sleep(2);
	}
}

/** The promise, or an error that says what did not come. */
export function soon(promise, what, limit = 15000) {
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(Error(`waited too long for ${what}`)), limit);
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Everybody has every step the room gave out, and nothing waits. */
export async function allSettled(room, seats, what = "the writers to settle") {
	await until(
		() => !room.held && seats.every((seat) => seat.online && seat.host.seen === room.delivered && !seat.host.pending.size),
		what,
	);
}

/** Listens to a room and keeps every step after the step `after` that it gives out, as it gives them. */
export function takeNotes(room, after = 0) {
	const taken = [];
	room.join({
		writer: "",
		after,
		line: room.line,
		send(head, body) {
			if (head.e === "step") taken.push({ number: head.number, step: body });
		},
	});
	return taken;
}

/** The text that the steps make of `text`, in a module that did nothing else: the log played from the start. */
export function played(text, taken, from = 0) {
	const host = makeHost();
	host.open(text, { as: "writer", writer: "nobody", seen: from });
	for (const { number, step } of taken) {
		const got = host.receive(number, step);
		if (!got.ok) throw Error(`step ${number} can't be played: ${got.why}`);
	}
	const out = textOf(host);
	host.dispose();
	return out;
}

/**
 * The text that proposing `steps` makes of `text`, in a log that did nothing else. The steps are
 * the bytes writers made, in the order they were proposed.
 */
export function proposed(text, steps) {
	const host = makeHost();
	host.open(text, { as: "log" });
	for (const step of steps) host.propose(step);
	const out = { text: textOf(host), last: host.state().last };
	host.dispose();
	return out;
}

/** What stands in the place of the rooms while no server runs. */
export const away = {
	build: BUILD,
	async open() {
		throw Object.assign(Error("no server runs"), { kind: "offline" });
	},
};

/** A link that can lose its connection, and the answers to what it sent. */
export function flaky(link) {
	const state = { down: false, loseAnswers: false, open: new Set() };
	const offline = () => Object.assign(Error("the connection is lost"), { kind: "offline" });
	return {
		state,
		get build() {
			return link.build;
		},
		async load() {
			if (state.down) throw offline();
			const got = await link.load();
			if (state.down) throw offline();
			return got;
		},
		async post(step) {
			if (state.down) throw offline();
			const answer = await link.post(step);
			if (state.down || state.loseAnswers) throw offline();
			return answer;
		},
		listen(ask, onEvent) {
			if (state.down) {
				queueMicrotask(() => onEvent({ e: "closed" }, null));
				return { close() {} };
			}
			const inner = link.listen(ask, onEvent);
			state.open.add(inner);
			return inner;
		},
		cut() {
			state.down = true;
			for (const inner of state.open) inner.close();
			state.open.clear();
		},
		mend() {
			state.down = false;
		},
	};
}

/** A .glb of this JSON, with `numbers` after it. */
export function glb(json, numbers = []) {
	let text = JSON.stringify({ asset: { version: "2.0" }, ...json });
	text = text.padEnd(Math.ceil(Buffer.byteLength(text) / 4) * 4);
	const more = Buffer.from(new Float32Array(numbers).buffer);
	const head = Buffer.alloc(20);
	head.write("glTF", "latin1");
	for (const [at, value] of [[4, 2], [8, 28 + text.length + more.length], [12, text.length], [16, 0x4e4f534a]]) head.writeUInt32LE(value, at);
	const next = Buffer.alloc(8);
	next.writeUInt32LE(more.length, 0);
	next.writeUInt32LE(0x004e4942, 4);
	return Buffer.concat([head, Buffer.from(text), next, more]);
}
