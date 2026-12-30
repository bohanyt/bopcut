// A Lottie animation for the checks: a red square of 40 that goes from the left edge to the right one of a picture of
// 200 by 200 in one second, straight and evenly.
import { crc32, deflateRawSync } from "node:zlib";

const still = (k) => ({ a: 0, k });
export const LOTTIE = JSON.stringify({
	v: "5.7.4", fr: 30, ip: 0, op: 30, w: 200, h: 200,
	layers: [{
		ddd: 0, ind: 1, ty: 4, sr: 1, ao: 0, ip: 0, op: 30, st: 0,
		ks: { o: still(100), r: still(0), p: still([0, 0, 0]), a: still([0, 0, 0]), s: still([100, 100, 100]) },
		shapes: [{
			ty: "gr", np: 3,
			it: [
				{ ty: "rc", d: 1, s: still([40, 40]), r: still(0), p: { a: 1, k: [{ t: 0, s: [20, 100], i: { x: 1, y: 1 }, o: { x: 0, y: 0 } }, { t: 30, s: [180, 100] }] } },
				{ ty: "fl", c: still([1, 0, 0, 1]), o: still(100), r: 1 },
				{ ty: "tr", p: still([0, 0]), a: still([0, 0]), s: still([100, 100]), r: still(0), o: still(100) },
			],
		}],
	}],
});

/** A zip of `[name, text]`s, each packed. */
export function zipped(files) {
	const [parts, list] = [[], []];
	let at = 0;
	for (const [name, text] of files) {
		const [title, whole] = [Buffer.from(name), Buffer.from(text)];
		const packed = deflateRawSync(whole);
		const facts = Buffer.alloc(26);
		facts.writeUInt16LE(20, 0);
		facts.writeUInt16LE(8, 4);
		facts.writeUInt32LE(crc32(whole), 10);
		facts.writeUInt32LE(packed.length, 14);
		facts.writeUInt32LE(whole.length, 18);
		facts.writeUInt16LE(title.length, 22);
		const row = Buffer.alloc(14);
		row.writeUInt32LE(at, 10);
		parts.push(Buffer.from("PK\x03\x04", "latin1"), facts, title, packed);
		list.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), facts, row, title);
		at += 30 + title.length + packed.length;
	}
	const rows = Buffer.concat(list);
	const end = Buffer.alloc(22);
	end.write("PK\x05\x06", "latin1");
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(rows.length, 12);
	end.writeUInt32LE(at, 16);
	return Buffer.concat([...parts, rows, end]);
}

/** The same animation as a `.lottie`, whose first file is its list of contents. */
export const DOT_LOTTIE = zipped([["manifest.json", JSON.stringify({ version: "2", animations: [{ id: "move" }] })], ["a/move.json", LOTTIE]]);
