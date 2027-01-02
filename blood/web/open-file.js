// Looks into a picture, video, sound or table of colors the user dropped.
import { fontIn, isFont } from "./font-names.js";
import { lengthOf, openVideo } from "./frames.js";
import { LARGEST_LOTTIE, lottieFacts } from "./sources/lottie-facts.js";
import { inWords } from "./refusals.js";
import { say } from "./words.js";

/** What a reader says that programs use too (font-names.js, space/parse.js), for the person. */
const inTheirs = (error) => {
	throw Error(inWords(error.message));
};

/** A picture stays on the timeline this long, in seconds. */
export const PICTURE = 3;

/** Browsers know no type for these. */
export const isTable = (file) => /\.cube$/i.test(file.name);

/** What the server reads and a browser does not: photos with their light, 3D models, buildings of blocks, fonts. */
export const FOR_SERVER = [".ttf", ".otf", ".woff", ".woff2", ".hdr", ".glb", ".heic", ".litematic", ".schem", ".schematic", ".nbt"];
export const isForServer = (file) => [...FOR_SERVER, ...OTHER_MODELS].some((ending) => file.name.toLowerCase().endsWith(ending));

/** 3D models of other programs. They are made into a .glb before they come in (`asKnown`). */
export const OTHER_MODELS = [".gltf", ".vrm", ".fbx", ".obj", ".dae", ".stl", ".ply"];

const lottieIn = async (file) => (file.size > LARGEST_LOTTIE ? null : lottieFacts(new Uint8Array(await file.arrayBuffer())));

/** A Lottie animation is often saved as `.json`, as projects are. Answers it under an ending of its own, or null when it is none. */
export async function lottieOf(file) {
	if (!/\.json$/i.test(file.name) || !(await lottieIn(file))) return null;
	return new File([file], file.name.replace(/\.json$/i, ".lottie"), { lastModified: file.lastModified });
}

/** The file as the editor keeps it: a 3D model of another program as a .glb, any other file as it is. */
export async function asKnown(file) {
	const ending = OTHER_MODELS.find((one) => file.name.toLowerCase().endsWith(one));
	if (!ending) return file;
	const { asGlb } = await import("./space/parse.js");
	const bytes = await asGlb(await file.arrayBuffer()).catch(inTheirs);
	return new File([bytes], `${file.name.slice(0, -ending.length)}.glb`, { type: "model/gltf-binary", lastModified: file.lastModified });
}

/**
 * Whether it is a recording that was cut off, as when the program that made it stopped: an MP4 or MOV file without its index,
 * which is written last. Only the beginning of each of its boxes is read.
 */
export async function isCutOff(file) {
	if (!/\.(mp4|mov|m4v|m4a)$/i.test(file.name)) return false;
	for (let at = 0, n = 0; at < file.size; n++) {
		if (n > 10000) return false;
		const view = new DataView(await file.slice(at, at + 16).arrayBuffer());
		if (view.byteLength < 8) return n > 0;
		const kind = String.fromCharCode(...new Uint8Array(view.buffer, 4, 4));
		if (!n && kind !== "ftyp" && kind !== "wide" && kind !== "mdat") return false;
		if (kind === "moov") return at + view.getUint32(0) > file.size;
		const size = view.getUint32(0);
		// 0 is all that is left, and 1 says that the size stands behind the name.
		if (size === 0) return true;
		const long = size === 1 && view.byteLength === 16 ? Number(view.getBigUint64(8)) : size;
		if (long < 8) return false;
		at += long;
	}
	return file.size > 0;
}

/** What a file is by its ending, where the computer knows no kind for it, as many do for recordings of a phone or a camera. */
const ENDINGS = { video: /\.(mp4|m4v|mov|qt|webm|mkv|avi|3gp|3g2|mts|m2ts|ts|mpe?g|wmv|flv)$/i, audio: /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|wma|aiff?)$/i, image: /\.(jpe?g|jfif|png|webp|gif|avif|bmp|svg)$/i };
export function kindOf({ type, name }) {
	const [kind] = type.split("/");
	return ENDINGS[kind] ? kind : Object.keys(ENDINGS).find((one) => ENDINGS[one].test(name));
}

/** How the files begin that hold videos and sounds. Another one is none, whatever it is called. */
const BEGINNINGS = [/^....(ftyp|wide|mdat|moov|free|skip|pnot)/s, /^\x1aE\xdf\xa3/, /^(RIFF|FORM|OggS|fLaC|ID3|FLV|\.RMF)/, /^0&\xb2u/, /^\0\0\x01[\xb3\xba]/, /^G/, /^....G/s, /^\xff[\xe0-\xff]/];
const beginsAs = async (file) => String.fromCharCode(...new Uint8Array(await file.slice(0, 16).arrayBuffer()));

/** Whether a video file has pictures in it, where the browser shows none: it plays the sound of a kind it can't draw. */
async function hasPicture(file) {
	const read = async (from, to) => new TextDecoder("latin1").decode(await file.slice(from, to).arrayBuffer());
	if (!BEGINNINGS[0].test(await beginsAs(file))) return /\bV_/.test(await read(0, 1 << 20));
	for (let at = 0, n = 0; at + 16 <= file.size && n < 10000; n++) {
		const view = new DataView(await file.slice(at, at + 16).arrayBuffer());
		const size = view.getUint32(0);
		const long = size === 1 ? Number(view.getBigUint64(8)) : size || file.size - at;
		if (String.fromCharCode(...new Uint8Array(view.buffer, 4, 4)) === "moov") return (await read(at, at + Math.min(long, 64 << 20))).includes("vide");
		if (long < 8) return false;
		at += long;
	}
	return false;
}

/** As `openFile`, where there is a server: `{ remake: true }` for a video or a sound that only FFmpeg can read (server/playable.js). */
export async function openOrRemake(file) {
	const kind = kindOf(file);
	try {
		const opened = await openFile(file);
		if (kind !== "video" || opened.what !== "sound" || !(await hasPicture(file))) return opened;
		URL.revokeObjectURL(opened.url);
	} catch (error) {
		const begins = ["video", "audio"].includes(kind) && (await beginsAs(file));
		if (!begins || !BEGINNINGS.some((one) => one.test(begins)) || (await isCutOff(file))) throw error;
	}
	return { remake: true };
}

/** What is said while that is made. */
export const remaking = ({ name }) => say(`${name}: making a copy that plays here`, `${name}: dibuatkan salinan yang bisa diputar di sini`);

/** Answers what `media.add` needs, or throws an Error whose text the user may read. */
export async function openFile(file) {
	const kind = kindOf(file);
	if (isTable(file)) {
		if (!/^\s*LUT_[13]D_SIZE\s+\d+/im.test(await file.text())) throw Error(say("it has no table of colors", "tidak ada tabel warna di dalamnya"));
		return { id: crypto.randomUUID(), name: file.name, what: "lut", url: URL.createObjectURL(file) };
	}
	if (isFont(file)) return { id: crypto.randomUUID(), name: file.name, what: "font", font: await fontIn(file).catch(inTheirs), url: URL.createObjectURL(file) };
	if (/\.glb$/i.test(file.name)) return { id: crypto.randomUUID(), name: file.name, what: "model", url: URL.createObjectURL(file) };
	if (/\.lottie$/i.test(file.name)) {
		const facts = await lottieIn(file);
		if (!facts) throw Error(say("it is no Lottie animation that can be read", "ini bukan animasi Lottie yang bisa dibaca"));
		return { id: crypto.randomUUID(), name: file.name, what: "image", seconds: PICTURE, url: URL.createObjectURL(file), width: facts.width, height: facts.height };
	}
	if (!kind)
		throw Error(say("this kind of file is not supported", "jenis file ini tidak didukung"));
	const url = URL.createObjectURL(file);
	const id = crypto.randomUUID();
	try {
		if (kind === "image") {
			const bitmap = await createImageBitmap(file).catch(() => {
				throw Error(say("the browser can’t read it", "browser tidak bisa membacanya"));
			});
			const { width, height } = bitmap;
			bitmap.close();
			return { id, name: file.name, what: "image", seconds: PICTURE, url, width, height };
		}
		const opened = await openVideo(url);
		try {
			const seconds = await lengthOf(opened);
			// A video file can hold only sound.
			const { videoWidth: width, videoHeight: height } = opened;
			if (!width) return { id, name: file.name, what: "sound", seconds, url };
			return { id, name: file.name, what: "video", seconds, url, width, height };
		} finally {
			// It would go on reading, and fail with an error in the page when the address is taken back.
			opened.removeAttribute("src");
			opened.load();
		}
	} catch (error) {
		URL.revokeObjectURL(url);
		if (kind !== "image" && (await isCutOff(file)))
			throw Error(say("the recording was cut off, and its index at the end is missing. Use the finished recording, or a repaired copy", "rekamannya terputus, jadi indeks di akhir file tidak ada. Pakai rekaman yang selesai, atau salinan yang sudah diperbaiki"));
		throw error;
	}
}
