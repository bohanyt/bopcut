// Writes the last seconds of the microphone into a file, all the while a take is made: `{ memory, name }` begins it, and
// "forget" ends it and takes the file away. It is a thread of its own, so it goes on while the page draws, and what it
// wrote is with the system at once: a browser that is ended hard loses what came since the last time, EVERY or so.
// The file is the memory as it is (tail.js): the samples first, and after them how far they go.
import { COUNT, FOLDER, Ring, SAMPLES } from "./tail.js";

/** Milliseconds. */
const EVERY = 10;

let handle = null;
let folder = null;
let name = "";
let clock = 0;
let isOver = false;

function copied(memory) {
	const ring = new Ring(memory);
	const size = ring.samples.length;
	let written = 0;
	return () => {
		const end = Atomics.load(ring.count, 0);
		if (end <= written) return;
		const about = new Uint8Array(memory).slice(0, SAMPLES);
		for (let at = Math.max(written, end - size); at < end; ) {
			const place = at % size;
			const length = Math.min(end - at, size - place);
			handle.write(ring.samples.slice(place, place + length), { at: SAMPLES + place * 2 });
			at += length;
		}
		new Int32Array(about.buffer, COUNT, 1)[0] = end;
		handle.write(about, { at: 0 });
		written = end;
	};
}

async function begin({ memory, name: own }) {
	name = own;
	folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
	handle = await (await folder.getFileHandle(name, { create: true })).createSyncAccessHandle();
	if (isOver) return forget();
	handle.truncate(memory.byteLength);
	const write = copied(memory);
	write();
	clock = setInterval(() => {
		try {
			write();
		} catch {
			// The disk is full, perhaps: the pieces go on without this.
			clearInterval(clock);
		}
	}, EVERY);
}

async function forget() {
	isOver = true;
	clearInterval(clock);
	// It is still being opened: `begin` comes here then.
	if (!handle) return;
	handle.close();
	await folder.removeEntry(name).catch(() => {});
	close();
}

addEventListener("message", ({ data }) => void (data === "forget" ? forget() : begin(data)).catch(() => close()));
