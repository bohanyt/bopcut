// Decodes sound for the mix that plays (sound.js), beside the page: there a second has some fifty pieces to take from a
// decoder for each file, and none comes while the page draws.
//
//   { key, does: "open", address, track, reader }    one audio track of a file; `reader` is where the file reader is
//   { key, does: "want", block, index, count }       the first `count` samples of a block; `block` is what it is called here
//   { key, does: "leave", block }
//   { key, does: "rest" }                            nothing plays any more: no decoder waits for what comes next
//   { key, does: "close" }
//
// It answers with the same `key`: { is: "open", rate, channels, seconds, frames, over }, "silent", "broken" with `why`, "changed",
// "part" with `block`, `at`, `left` and maybe `right`, and "end" with `block` and maybe `why`.
import { Decoding, openSound } from "./blocks.js";

/** By key: what was opened, or is on its way, and its blocks. */
const files = new Map();

async function open({ key, address, track, reader }) {
	const file = { opened: null, blocks: new Map(), isGone: false };
	files.set(key, file);
	try {
		const made = await openSound(await import(reader), address, track, () => file.isGone || postMessage({ key, is: "changed" }));
		if (file.isGone) return made?.close();
		if (!made) return postMessage({ key, is: "silent" });
		file.opened = made;
		const { rate, channels, seconds, frames, over } = made;
		postMessage({ key, is: "open", rate, channels, seconds, frames, over });
	} catch (e) {
		if (!file.isGone) postMessage({ key, is: "broken", why: String(e?.message ?? e) });
	}
}

const blockOf = (key, file, block, index) =>
	new Decoding(file.opened, index, {
		put: (at, left, right) => postMessage({ key, is: "part", block, index, at, left, right: right === left ? null : right }, right === left ? [left.buffer] : [left.buffer, right.buffer]),
		ends: (error) => file.isGone || postMessage({ key, is: "end", block, index, why: error ? String(error.message ?? error) : undefined }),
	});

self.onmessage = ({ data }) => {
	const { key, does, block, index } = data;
	if (does === "open") return void open(data);
	const file = files.get(key);
	if (!file?.opened && does !== "close") return;
	if (does === "want") {
		if (!file.blocks.has(block)) file.blocks.set(block, blockOf(key, file, block, index));
		file.blocks.get(block).want(data.count);
	} else if (does === "leave") {
		file.blocks.get(block)?.leave();
		file.blocks.delete(block);
	} else if (does === "rest") file.opened.rest();
	else if (does === "close" && file) {
		file.isGone = true;
		for (const decoding of file.blocks.values()) decoding.leave();
		file.opened?.close();
		files.delete(key);
	}
};
