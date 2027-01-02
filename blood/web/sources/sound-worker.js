// Decodes sound for the mix that plays (sound.js), beside the page: there a second has some fifty pieces to take from a
// decoder for each file, and none comes while the page draws.
//
//   { key, does: "open", address, track, reader }    one audio track of a file; `reader` is where the file reader is
//   { key, does: "want", index, count }              the first `count` samples of a block
//   { key, does: "leave", index }, { key, does: "close" }
//
// It answers with the same `key`: { is: "open", rate, channels, seconds, frames, over }, "silent", "broken" with `why`, "changed",
// "part" with `index`, `at`, `left` and maybe `right`, and "end" with `index` and maybe `why`.
import { Decoding, openSound } from "./blocks.js";

/** So many seconds go over together, or fewer once all is there that somebody wants. */
const PART = 0.25;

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

function blockOf(key, file, index) {
	const block = { wanted: 0, decoding: null };
	const size = Math.round(PART * file.opened.rate);
	/** What goes over next: where it begins, and how much is in it. */
	let [left, right, begins, count, isMono] = [null, null, 0, 0, true];
	const send = () => {
		if (!count) return;
		const [l, r] = [left.slice(0, count), isMono ? null : right.slice(0, count)];
		postMessage({ key, is: "part", index, at: begins, left: l, right: r }, r ? [l.buffer, r.buffer] : [l.buffer]);
		count = 0;
		isMono = true;
	};
	const put = (at, l, r) => {
		if (count && at !== begins + count) send();
		if (!left || left.length < count + l.length) {
			const [a, b] = [left, right];
			[left, right] = [new Float32Array(count + l.length + size), new Float32Array(count + l.length + size)];
			if (count) left.set(a.subarray(0, count));
			if (count) right.set(b.subarray(0, count));
		}
		if (!count) begins = at;
		left.set(l, count);
		right.set(r, count);
		// Where both are one view there is one channel.
		isMono &&= l.byteOffset === r.byteOffset && l.buffer === r.buffer;
		count += l.length;
		if (count >= size || (begins < block.wanted && begins + count >= block.wanted)) send();
	};
	const ends = (error) => {
		send();
		if (!file.isGone) postMessage({ key, is: "end", index, why: error ? String(error.message ?? error) : undefined });
	};
	block.decoding = new Decoding(file.opened, index, { put, ends });
	return block;
}

self.onmessage = ({ data }) => {
	const { key, does, index } = data;
	if (does === "open") return void open(data);
	const file = files.get(key);
	if (!file?.opened && does !== "close") return;
	if (does === "want") {
		if (!file.blocks.has(index)) file.blocks.set(index, blockOf(key, file, index));
		const block = file.blocks.get(index);
		block.wanted = Math.max(block.wanted, data.count);
		block.decoding.want(data.count);
	} else if (does === "leave") {
		file.blocks.get(index)?.decoding.leave();
		file.blocks.delete(index);
	} else if (does === "close" && file) {
		file.isGone = true;
		for (const { decoding } of file.blocks.values()) decoding.leave();
		file.opened?.close();
		files.delete(key);
	}
};
