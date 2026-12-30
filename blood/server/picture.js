// The small picture of a project, for the list of projects: one file in its folder, `picture-<step>.webp`, a .png or a
// .jpg. `step` is the last step of the log it shows, so a page knows without drawing whether it is of the project as
// it is now. It is no part of the project: it is in no step, no undo and no `.bopcut`, and goes with the folder.
import { randomUUID } from "node:crypto";
import { readdir, rm, writeFile } from "node:fs/promises";
import { renameSoon } from "./disk.js";
import { Refusal } from "./refusal.js";

/** The largest that is taken, in bytes, and in points of a side. */
export const LARGEST_PICTURE = 512 * 1024;
const LONGEST_SIDE = 4096;
const NAME = /^picture-(\d{1,15})\.(webp|png|jpg)$/;

const says = (bytes, at, word) => bytes.toString("latin1", at, at + word.length) === word;

/** The size in a WebP file: its parts are walked to the one that holds the picture. */
function webp(bytes) {
	if (!says(bytes, 0, "RIFF") || !says(bytes, 8, "WEBP") || bytes.readUInt32LE(4) + 8 !== bytes.length) return null;
	for (let at = 12; at + 8 <= bytes.length; ) {
		const size = bytes.readUInt32LE(at + 4);
		const from = at + 8;
		if (from + size > bytes.length) return null;
		if (says(bytes, at, "VP8 ") && size >= 10 && bytes.readUIntBE(from + 3, 3) === 0x9d012a) return [bytes.readUInt16LE(from + 6) & 0x3fff, bytes.readUInt16LE(from + 8) & 0x3fff];
		if (says(bytes, at, "VP8L") && size >= 5 && bytes[from] === 0x2f) {
			const both = bytes.readUInt32LE(from + 1);
			return [(both & 0x3fff) + 1, ((both >>> 14) & 0x3fff) + 1];
		}
		at = from + size + (size % 2);
	}
	return null;
}

function png(bytes) {
	const isWhole = bytes.length > 45 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a && says(bytes, 12, "IHDR") && says(bytes, bytes.length - 8, "IEND");
	return isWhole ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : null;
}

function jpg(bytes) {
	if (bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null;
	for (let at = 2; at + 9 <= bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
		const mark = bytes[at + 1];
		// The parts that say how large it is, and none of the tables between them.
		if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
	}
	return null;
}

/** What picture these bytes are, whatever they are called: `{ ending, width, height }`, or null for none that is taken. */
export function pictureOf(given) {
	if (given.length < 30 || given.length > LARGEST_PICTURE) return null;
	const bytes = Buffer.from(given.buffer, given.byteOffset, given.length);
	for (const [ending, read] of Object.entries({ webp, png, jpg })) {
		const [width, height] = read(bytes) ?? [];
		if (width > 0 && height > 0 && Math.max(width, height) <= LONGEST_SIDE) return { ending, width, height };
	}
	return null;
}

/** The picture in a project's folder: `{ name, step }`, or null. */
export async function pictureIn(folder) {
	const all = (await readdir(folder).catch(() => [])).flatMap((name) => (NAME.test(name) ? [{ name, step: Number(NAME.exec(name)[1]) }] : []));
	return all.sort((a, b) => b.step - a.step)[0] ?? null;
}

/**
 * Puts these bytes in the place of the picture of a project. The folder has to be there. One of an earlier step than the
 * one that is there comes from a page that was slow: the later one stays, and the answer has its step.
 */
export async function keepPicture(folder, bytes, step) {
	const about = pictureOf(bytes);
	if (!about) throw new Refusal("call", "This is no small picture: send a whole WebP, PNG or JPEG.", { status: 415 });
	const there = await pictureIn(folder);
	if (there?.step > step) return { step: there.step, stays: true };
	const name = `picture-${step}.${about.ending}`;
	const part = `${folder}/picture-${randomUUID()}.new`;
	try {
		await writeFile(part, bytes, { flag: "wx" });
		await renameSoon(part, `${folder}/${name}`);
	} catch (error) {
		await rm(part, { force: true }).catch(() => {});
		if (error.code === "ENOENT") throw new Refusal("gone", "There is no such project.");
		throw error;
	}
	// A later one that came in this moment stays too.
	for (const old of await readdir(folder)) if (Number(NAME.exec(old)?.[1]) <= step && old !== name) await rm(`${folder}/${old}`, { force: true }).catch(() => {});
	return { step, ...about };
}
