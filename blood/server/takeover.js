// Projects of the editor before this one, copied into the folder of this one. What lies in its data folder is read and
// never written: `<data>/projects/<id>/` has `project.json` and the media, whose files get a second name (a hard link),
// or are copied, or used where they are.
//
// A project is made beside its place and renamed into it, so the editor may run meanwhile and nobody sees half of one.
// One that is here already stays as it is: when its original changed since, it can come as a second one beside it.

import { randomUUID } from "node:crypto";
import { copyFile, link, mkdir, readdir, readFile, realpath, rm, stat, statfs, utimes, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { comesAs, FETCHED, PLAIN, USUAL } from "../web/fonts/fonts.js";
import { SHIPPED } from "../web/fonts/list.js";
import { renameSoon } from "./disk.js";
import { alike } from "./same.js";
import { kindOf } from "./files.js";
import { fontOf, LARGEST_FONT } from "./font-file.js";
import { familiesIn } from "./fonts.js";
import { isFileId, put } from "./outside.js";
import { keepPicture, LARGEST_PICTURE, pictureOf } from "./picture.js";
import { cleaned } from "./brief.js";
import { LONGEST_SCRIPT } from "./script-http.js";
import { hashOf, makeProject, readRecords } from "./store.js";
import { emptyProject } from "./agents.js";
import { Refusal } from "./refusal.js";
import { Versions } from "./versions.js";

/** The name of a project's folder, there and here. */
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** The most places named where a project's text comes out another. */
const MOST = 12;
/** What stays free on the disk, in bytes. */
export const SPARE = 200 * 1048576;
const slashes = (path) => path.replaceAll("\\", "/").replace(/\/+$/, "");
const jsonOf = (path) => readFile(path, "utf8").then(JSON.parse).catch(() => null);
const there = (path) => stat(path).then(() => true, () => false);
const [encoder, decoder] = [new TextEncoder(), new TextDecoder()];

/** Whether an entry of a folder may be a folder: one that somebody moved to another disk is a link (on Windows a junction) to it. */
export const isPlace = (one) => one.isDirectory() || one.isSymbolicLink();

/** The ids of the projects in the data folder of the other editor. */
export async function projectsIn(data) {
	const all = await readdir(`${slashes(data)}/projects`, { withFileTypes: true }).catch(() => {
		throw new Refusal("call", `"${data}" has no folder "projects": it is not the data folder of the editor.`);
	});
	const out = [];
	for (const one of all) if (isPlace(one) && ID.test(one.name) && (await there(`${slashes(data)}/projects/${one.name}/project.json`))) out.push(one.name);
	return out.sort();
}

/** What tells of a file that nobody wrote it since: its length and its time. */
export const stampOf = ({ size, mtimeMs }) => `${size}:${Math.round(mtimeMs)}`;

/** The one name of a folder, for telling whether two are the same. */
export async function placeOf(path) {
	const real = slashes(await realpath(path).catch(() => resolve(path)));
	return process.platform === "win32" ? real.toLowerCase() : real;
}

/** The longest id that this editor opens (room.js). */
export const LONGEST_ID = 80;
/** The id a project gets here: the other editor allows longer ones than this one opens. */
export const shortOf = (id) => (id.length <= LONGEST_ID ? id : `${id.slice(0, 71)}-${hashOf(id).slice(0, 8)}`);

/** What is said to agents is no book: a larger file is something else. */
const LARGEST_RULES = 256 << 10;

/**
 * The texts in which the person wrote for agents how they want things, "PREFERENCES.md", each once: in the data folder
 * of the other editor, in the folder of its agents, and in those of `more`, which may name the file itself too.
 * Answers `[{ path, text }]`.
 */
export async function preferencesIn(data, more = []) {
	const out = [];
	for (const at of [data, `${slashes(data)}/workspace`, ...more]) {
		const path = /\.(md|txt)$/i.test(at) ? slashes(at) : `${slashes(at)}/PREFERENCES.md`;
		const about = await stat(path).catch(() => null);
		if (!about?.isFile() || about.size > LARGEST_RULES) continue;
		const text = (await readFile(path, "utf8")).replace(/^\uFEFF/, "").trim();
		if (text && !out.some((one) => one.text === text)) out.push({ path, text });
	}
	return out;
}

/** Families that come with this editor, often in one weight only. */
const COMES = new Set(SHIPPED.map(([family]) => family.toLowerCase()));
/** Families that need no file: those of this editor, those most computers have and nobody can fetch, and the plain ones of CSS. */
const NEEDS_NO_FILE = new Set([PLAIN, ...USUAL.filter((family) => !FETCHED.includes(family)), ...SHIPPED.map(([family]) => family), "sans-serif", "serif", "monospace", "cursive", "system-ui"].map((family) => family.toLowerCase()));

/**
 * The person's own fonts, which the other editor keeps for all projects: in "fonts" of its data folder, of the folder
 * of its agents and of those of `more`, and in that of each pack there. Answers `[{ path, family, bytes }]`.
 */
export async function fontsIn(data, more = []) {
	const out = [];
	for (const at of new Set([data, `${slashes(data)}/workspace`, ...more].map(slashes))) {
		const packs = await readdir(`${at}/packs`, { withFileTypes: true }).catch(() => []);
		for (const folder of [`${at}/fonts`, ...packs.filter((one) => one.isDirectory()).map((one) => `${at}/packs/${one.name}/fonts`)]) {
			for (const one of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
				if (!one.isFile() || kindOf(one.name) !== "font") continue;
				const path = `${folder}/${one.name}`;
				const bytes = (await stat(path)).size;
				if (bytes > LARGEST_FONT) continue;
				try {
					out.push({ path, bytes, family: fontOf(await readFile(path)).family });
				} catch {
					// No font, whatever its name says. A text that wants it is told of below.
				}
			}
		}
	}
	return out;
}

/** The brief of a project, which the other editor keeps there too: "briefs/ID.json". Null when nobody wrote in it. */
export async function briefIn(data, id, more = []) {
	for (const at of new Set([`${slashes(data)}/workspace`, ...more].map(slashes))) {
		try {
			const { goal, sources, updatedAt } = JSON.parse(await readFile(`${at}/briefs/${id}.json`, "utf8"));
			const brief = cleaned({ goal, sources: (sources ?? []).map(({ addedAt, ...one }) => ({ ...one, added: Date.parse(addedAt) })), updated: Date.parse(updatedAt) });
			if (brief.goal.trim() || brief.sources.length) return brief;
		} catch {
			// There is none, or it can't be read.
		}
	}
	return null;
}

/** The script of a project, which the other editor keeps with its agents' files: "scripts/ID.txt" (or, without one, .md) in "workspace" of its data folder, or in those of `more`. */
export async function scriptIn(data, id, more = []) {
	for (const at of new Set([`${slashes(data)}/workspace`, ...more].map(slashes))) {
		for (const ending of ["txt", "md"]) {
			const text = await readFile(`${at}/scripts/${id}.${ending}`, "utf8").catch(() => "");
			if (text.trim() && text.length <= LONGEST_SCRIPT) return text;
		}
	}
	return null;
}

/** Gives such texts to the package that keeps the person's rules. Answers what it says of each. */
export async function takePreferences(texts, { makeHost, outside, now = new Date().toISOString() }) {
	const host = makeHost();
	try {
		if (host.ready) await host.ready;
		const at = host.open(emptyProject({ id: "none", name: "None", width: 1920, height: 1080, now }), { as: "writer", writer: "nobody", seen: 0 });
		if (!at.ok) throw new Refusal("call", at.why);
		return texts.map(({ path, text }) => {
			const answer = host.message("habits.take_over", { now, library: outside.library("habits") ?? {} }, text);
			if (!answer.ok) return { path, why: answer.why };
			if (answer.got.library !== undefined) outside.setLibrary("habits", answer.got.library);
			return { path, said: answer.text ? decoder.decode(answer.text).trim() : "" };
		});
	} finally {
		host.dispose();
	}
}

const short = (value) => {
	const text = value === undefined ? "nothing" : JSON.stringify(value);
	return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};

/** Where two JSON values are not the same, by what they mean: `[{ at, was, now }]`. */
export function differences(was, now, at = "", out = []) {
	if (was === now) return out;
	const both = [was, now].every((one) => one !== null && typeof one === "object") && Array.isArray(was) === Array.isArray(now);
	if (!both) out.push({ at: at || "the project", was: short(was), now: short(now) });
	else if (Array.isArray(was)) for (let i = 0; i < Math.max(was.length, now.length); i += 1) differences(was[i], now[i], `${at}[${i}]`, out);
	else for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) differences(was[key], now[key], at ? `${at}.${key}` : key, out);
	return out;
}

/**
 * Whether a project is here: "same" when what it is now was copied before, "changed" when it is here as it was before,
 * else null. A second one that came later lies beside the first, and says whose it is.
 */
async function hereIs(root, id, now) {
	const own = shortOf(id);
	let sum = null;
	for (const one of await readdir(root).catch(() => [])) {
		// Not what is left of a copy that was cut off.
		if (!ID.test(one) || one.length > LONGEST_ID) continue;
		const { from } = await readFile(`${root}/${one}/owner.json`, "utf8").then(JSON.parse).catch(() => ({}));
		if (from?.what === "copy" && from.of === id && from.sum === now) return "same";
		if (one === own) sum = from?.sum ?? now;
	}
	return !(await there(`${root}/${own}`)) ? null : sum === null || sum === now ? "same" : "changed";
}

/** A text without the mark that some programs put in front of one. */
const withoutMark = (bytes) => (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes);

/** The names under each heading of `looks.kinds`, as the editor knows them. */
function kindsOf(host) {
	const answer = host.message("looks.kinds", {});
	if (!answer.ok) return null;
	const text = typeof answer.text === "string" ? answer.text : decoder.decode(answer.text);
	const out = {};
	let into = null;
	for (const line of text.split("\n")) {
		const heading = /^(\w+):$/.exec(line);
		if (heading) into = out[heading[1].toLowerCase()] = new Set();
		else if (into) into.add(/^ {2}([^:]+):/.exec(line)?.[1]);
	}
	return out;
}

/** Effects and masks on clips that this editor can't draw, each kind once. */
function unknownIn(project, kinds) {
	const found = new Set();
	const look = (value) => {
		if (value === null || typeof value !== "object") return;
		if (Array.isArray(value)) return value.forEach(look);
		for (const list of ["effects", "masks"]) if (Array.isArray(value[list])) for (const one of value[list]) if (typeof one?.type === "string" && kinds[list] && !kinds[list].has(one.type)) found.add(`the ${list.slice(0, -1)} "${one.type}"`);
		Object.values(value).forEach(look);
	};
	look(project.scenes);
	return [...found].sort();
}

/** What the other editor kept of each file, in `media/_metadata/<id>.json`: `Map(id → { file, name, kind, words … })`. */
async function aboutFiles(folder) {
	const out = new Map();
	for (const one of await readdir(`${folder}/media/_metadata`).catch(() => [])) {
		if (!one.endsWith(".json")) continue;
		let about;
		try {
			about = JSON.parse(await readFile(`${folder}/media/_metadata/${one}`, "utf8"));
		} catch {
			// Half a file: what lies there is known by its own name still.
			continue;
		}
		const number = (value) => (typeof value === "number" && value > 0 ? value : undefined);
		const words = (Array.isArray(about?.words) ? about.words : [])
			.filter((word) => typeof word?.text === "string" && word.text.trim() && word.start >= 0 && word.end >= word.start)
			.map(({ text, start, end, highlight }) => ({ text, start, end, ...(highlight === true && { highlight }) }));
		out.set(String(about?.id ?? one.slice(0, -5)), {
			// What an agent's draft brought there that was never kept: that editor shows it only when a clip plays it.
			isStaged: about?.staged === true,
			file: typeof about?.diskFile === "string" ? basename(about.diskFile) : null,
			bytes: number(about?.size),
			name: typeof about?.name === "string" ? about.name : undefined,
			facts: Object.fromEntries(Object.entries({ duration: number(about?.duration), width: number(about?.width), height: number(about?.height), fps: number(about?.fps), audio: about?.hasAudio === false ? 0 : undefined }).filter(([, value]) => value !== undefined)),
			words,
			...soundOf(about ?? {}),
			...comesFrom(about ?? {}),
		});
	}
	return out;
}

/** Which audio track of a recording is heard, and the beats somebody had found in a song, as its clips say it here. */
function soundOf({ audioTrack, beats }) {
	const at = Array.isArray(beats?.at) ? beats.at.filter((time, n, all) => time >= 0 && (!n || time >= all[n - 1] + 0.01)) : [];
	const isWhole = at.length > 0 && at.length === beats.at.length && Number.isInteger(beats.bar) && beats.bar >= 0;
	return { ...(Number.isSafeInteger(audioTrack) && audioTrack > 0 && { track: audioTrack }), ...(isWhole && { beats: { at, bar: beats.bar, ...(beats.hidden === true && { hidden: true }) } }) };
}

/** Whom to name for a sound, and the page of a video of which only the small copy is there: as the bin here has them. */
function comesFrom({ credit, light }) {
	const text = (value) => (typeof value === "string" ? value : undefined);
	const { width, height } = light?.larger ?? {};
	return {
		...(text(credit?.license) && { credit: { licence: credit.license, licenceUrl: text(credit.licenseUrl), by: text(credit.creator), title: text(credit.title), page: text(credit.pageUrl) } }),
		...(/^https?:/i.test(text(light?.url) ?? "") && Math.min(width, height) > 0 && { link: light.url, light: { height: Math.min(width, height), stopped: true }, size: { width, height } }),
	};
}

/** The ids of files that were taken out of the project there and wait a day for an undo: that editor deletes them then. */
async function removedIn(folder, known) {
	const names = await readdir(`${folder}/media/_removed`).catch(() => []);
	return new Set(names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)).filter((id) => !known.has(id)));
}

/** A version of the other editor: when it was kept, and why. */
const VERSION = /^(\d{13,15})-(draft|export|saved|restore)\.json\.gz$/;
const unpack = promisify(gunzip);
/** So many milliseconds. */
const YOUNG = 10000;
/** The formats of a project that open here. */
const OPENS = [31, 32];
/** No project is as large as this, and a damaged file may say it is. All versions of one that come along are no larger together. */
const LARGEST_TEXT = 256 << 20;

/** The earlier versions of a project there, the newest first: `[{ path, at, kind, … }]`, with what its list says of them. */
async function versionsIn(folder) {
	const names = (await readdir(`${folder}/versions`).catch(() => [])).filter((name) => VERSION.test(name));
	if (!names.length) return [];
	const { versions } = (await jsonOf(`${folder}/versions/index.json`)) ?? {};
	const said = new Map((Array.isArray(versions) ? versions : []).map((one) => [`${one?.id}.json.gz`, one]));
	return names
		.map((name) => {
			const [, time, kind] = VERSION.exec(name);
			return { path: `${folder}/versions/${name}`, at: new Date(Number(time)).toISOString(), kind, said: said.get(name) ?? {} };
		})
		.sort((a, b) => (a.at < b.at ? 1 : -1));
}

/** The text of one of those, as bytes, or null when it is no whole project or has more than `most` of them. */
async function textOf({ path }, most = LARGEST_TEXT) {
	try {
		const text = await unpack(await readFile(path), { maxOutputLength: most });
		const project = JSON.parse(decoder.decode(text));
		return project?.metadata && Array.isArray(project.scenes) ? text : null;
	} catch {
		return null;
	}
}

/** Whether one of those opens in the module. */
async function opensIn(host, version) {
	const text = await textOf(version);
	return !!text && OPENS.includes(JSON.parse(decoder.decode(text)).version) && host.open(text, { as: "log" }).ok;
}

/** Of a project whose file is damaged there, as after the power went while it was written: its latest version that is whole, `{ text, at }`, or null. That editor goes on from the same one. */
export async function wholeIn(folder) {
	for (const one of await versionsIn(folder)) {
		const text = await textOf(one);
		if (text) return { text, at: one.at };
	}
	return null;
}

/**
 * What belongs to a project there and is not in its text: `{ texts, stamp, words }`, a sum of its script and its brief,
 * one of the times of what is known of its files, and one of their words. `before` has some of these, whose words
 * are not read again.
 */
export async function restIn(folder, script, brief, before = []) {
	const sumOf = (value) => hashOf(JSON.stringify(value)).slice(0, 16);
	const texts = sumOf([script ?? "", brief && [brief.goal, brief.sources.map(({ kind, value }) => [kind, value])]]);
	const about = `${folder}/media/_metadata`;
	const names = (await readdir(about).catch(() => [])).sort();
	const stamp = sumOf(await Promise.all(names.map(async (name) => [name, await stat(`${about}/${name}`).then(stampOf, () => "")])));
	const same = before.find((one) => one?.stamp === stamp);
	const words = same?.words ?? sumOf([...(await aboutFiles(folder))].filter(([, one]) => one.words.length).map(([id, one]) => [id, one.words]).sort(([a], [b]) => (a < b ? -1 : 1)));
	return { texts, stamp, words };
}

/** Under so many bytes for each of its points a picture is of one colour. */
const ONE_COLOUR = 0.02;

/**
 * The small picture the other editor keeps of a project: a file without an ending. Null when there is none that is
 * sound, and when it is of one colour, as those are of a project that was only ever made by an agent: without one the
 * editor draws its own.
 */
export async function thumbnailIn(folder) {
	const path = `${folder}/thumbnail`;
	const about = await stat(path).catch(() => null);
	if (!about?.isFile() || about.size > LARGEST_PICTURE) return null;
	const bytes = await readFile(path).catch(() => null);
	const { width, height } = (bytes && pictureOf(bytes)) ?? {};
	return bytes?.length >= width * height * ONE_COLOUR ? bytes : null;
}

/** Whether a file was written a moment ago: then it may be written still. */
export const isYoung = ({ mtimeMs }) => Math.abs(Date.now() - mtimeMs) < YOUNG;

/** What of a project stays in the other editor: `["its undo"]`. */
async function leftBehind(folder) {
	return (await there(`${folder}/ops.jsonl`)) ? ["its undo"] : [];
}

/** What a video, a sound or a picture is called here: its own name, with the ending its file has. */
function nameOf(wanted, path) {
	const ending = extname(path);
	const name = String(wanted || basename(path));
	return extname(name).toLowerCase() === ending.toLowerCase() ? name : `${name}${ending}`;
}

/**
 * The project with each clip called by the file it plays, as the other editor shows it: it keeps another name inside, for a
 * clip that an agent put there often only "a" or "b". `names` has those of the files by their ids. What goes between two
 * clips keeps its kind: "a (wipe)" becomes "beach (wipe)". Answers `{ text, count }`, `count` the clips that got one.
 */
export function calledByFile(text, names) {
	const project = JSON.parse(decoder.decode(text));
	let count = 0;
	const look = (value) => {
		if (value === null || typeof value !== "object") return;
		if (!Array.isArray(value) && typeof value.mediaId === "string" && typeof value.name === "string" && "startTime" in value && names.has(value.mediaId)) {
			const file = names.get(value.mediaId);
			const name = value.transitionOf ? `${file}${/ \([^()]+\)$/.exec(value.name)?.[0] ?? ""}` : file;
			// A face that was taken out of a picture says more than its file.
			if (name !== value.name && value.name !== "Face") {
				value.name = name;
				count += 1;
			}
		}
		Object.values(value).forEach(look);
	};
	look(project.scenes);
	return count ? { text: encoder.encode(JSON.stringify(project)), count } : { text, count };
}

/** How the recorder there names what it made, in both of its languages: "Voice 3 · A03–A05". */
const RECORDED = /^(Voice|Rekaman) \d+( · .+)?$/;

/**
 * The recordings of a voice in a project's text know here which takes there are of them: so a line of the script counts
 * as said, and can be said again in its place. There only the name tells it. `voices` has `{ name, long }` of the files
 * that the recorder there made, by their ids; `long` are their seconds, where that is known.
 */
export function withTakes(text, voices) {
	const project = JSON.parse(decoder.decode(text));
	let count = 0;
	for (const scene of project.scenes ?? [])
		for (const track of scene.tracks?.audio ?? [])
			for (const clip of track.elements ?? []) {
				const { name, long } = voices.get(clip.mediaId) ?? {};
				if (!name || clip.params?.["voice.takes"]) continue;
				// A clip at another speed is not as long as its file.
				const length = clip.sourceDuration > 0 ? clip.sourceDuration / 120000 : (long ?? (clip.retime ? 0 : (clip.duration + (clip.trimStart ?? 0) + (clip.trimEnd ?? 0)) / 120000));
				if (!(length > 0)) continue;
				clip.params = { ...clip.params, "voice.takes": [{ media: clip.mediaId, length, name }] };
				count += 1;
			}
	return count ? encoder.encode(JSON.stringify(project)) : text;
}

/**
 * What that editor keeps with a file, and this one with the clips that play it: which audio track of a recording is heard,
 * and the beats of a song. `files` is what `aboutFiles` answers. New clips of such a recording get its track too.
 */
export function withSounds(text, files) {
	const heard = new Map([...files].filter(([, { track, beats }]) => track || beats));
	if (!heard.size) return text;
	const project = JSON.parse(decoder.decode(text));
	const look = (value) => {
		if (value === null || typeof value !== "object") return;
		const { track, beats } = (!Array.isArray(value) && "startTime" in value && heard.get(value.mediaId)) || {};
		if (track && value.type !== "image") value.params = { "sound.track": track, ...value.params };
		if (beats && value.type === "audio") value.params = { "sound.beats": beats, ...value.params };
		Object.values(value).forEach(look);
	};
	look(project.scenes);
	const tracks = Object.fromEntries([...heard].filter(([, { track }]) => track).map(([id, { track }]) => [id, track]));
	if (Object.keys(tracks).length) project.settings = { ...project.settings, audioTracks: { ...tracks, ...project.settings?.audioTracks } };
	return encoder.encode(JSON.stringify(project));
}

/**
 * Looks at one project and writes nothing. `fonts` is what `fontsIn` answered, `has(family, faces)` whether a font is
 * here for every project (fonts.js), `isAlive` whether the other editor may write in that folder now. Answers
 *   id, name, changed      which one, and when its file was written last
 *   stamp                  that time and its length (`stampOf`)
 *   refused                why it can't come over at all, or null
 *   damaged                when its file is damaged there: of when its latest version is, which comes in its place, or "" when
 *                          there is none. Else null
 *   versions               its earlier versions (`versionsIn`)
 *   here                   "same" when it was copied before, "changed" when the original changed since, else null
 *   files                  `[{ id, name, path, bytes, kind, words }]`: what comes along
 *   missing                names of files that clips play and that are not there either
 *   lost                   those files with their ids, `[{ id, name }]`
 *   folder, created, rest  the data folder it lies in, when it was made, and what belongs to it beside its text (`restIn`)
 *   gone                   those of them that the other editor knew, as in `files` without a path: their names, lengths
 *                          and words come along, so that the project here can say what it lacks and take it back
 *   changes                `[{ at, was, now }]`: where the project's text comes out another
 *   unknown                what is in it that this editor can't draw
 *   unfound                fonts of its texts that no file was found for
 *   weights                whether a text has a weight of a family of this editor that does not come with it
 *   wanted                 those, and the ones that are here without a weight it uses: `[{ family, faces }]`, for `OwnFonts.getUnasked`
 *   left                   what stays in the other editor only
 *   picture                the small picture of its list, or null
 *   script                 the text of its script (`scriptIn`), or null
 *   brief                  what the person wants to make (`briefIn`), or null
 *   sum                    the sum of its file there
 *   text                   the project as it was read
 *   named                  the same with its clips called by their files (`calledByFile`) and its recordings known as such
 *                          (`withTakes`), which is what comes here
 */
export async function examine({ data, id, root, makeHost, fonts = [], has = () => false, script = null, brief = null, isAlive = false }) {
	const folder = `${slashes(data)}/projects/${id}`;
	// Before it is read: one that is written right now counts as changed since.
	const about = await stat(`${folder}/project.json`);
	const file = await readFile(`${folder}/project.json`);
	let text = withoutMark(file);
	const out = { id, name: id, changed: about.mtime.toISOString(), stamp: stampOf(about), folder: await placeOf(data), sum: hashOf(file), refused: null, damaged: null, versions: await versionsIn(folder), here: null, files: [], missing: [], lost: [], gone: [], changes: [], unknown: [], unfound: [], wanted: [], weights: false, left: await leftBehind(folder), picture: await thumbnailIn(folder), script, brief, text };
	out.here = await hereIs(slashes(root), id, out.sum);
	let project;
	try {
		project = JSON.parse(decoder.decode(text));
	} catch {
		// Who writes it now has it whole in a moment.
		if (isAlive && isYoung(about)) throw new Refusal("again", "This project is being changed in the older editor right now. Try again in a moment.");
		const whole = await wholeIn(folder);
		if (!whole) return { ...out, damaged: "", refused: "its file is damaged there, and there is no earlier version of it" };
		text = whole.text;
		project = JSON.parse(decoder.decode(text));
		Object.assign(out, { text, damaged: whole.at, changed: whole.at });
	}
	out.name = String(project?.metadata?.name ?? id);
	// That editor writes it anew when it opens it.
	if (project?.version < OPENS[0]) return { ...out, refused: "it was last opened long ago. Open it once in the older editor, and bring it here then" };
	out.created = project?.metadata?.createdAt;
	out.rest = await restIn(folder, script, brief);
	const host = makeHost();
	try {
		if (host.ready) await host.ready;
		// Each version that is kept here later is compared with the latest one (review/versions.blood): that one has to open.
		while (out.versions.length && !(await opensIn(host, out.versions[0]))) out.versions.shift();
		// As the server opens it: what has to be put right is put right then.
		const at = host.open(text, { as: "log" });
		if (!at.ok) return { ...out, refused: at.why ?? "it can't be opened" };
		const saved = host.save();
		if (!saved.ok) return { ...out, refused: saved.why ?? "it can't be written" };
		out.changes = differences(project, JSON.parse(decoder.decode(saved.text)));
		// Only a writer is answered about what is in it.
		host.open(saved.text, { as: "writer", writer: "nobody", seen: 0 });
		const kinds = kindsOf(host);
		if (kinds) out.unknown = unknownIn(project, kinds);
		const known = await aboutFiles(folder);
		const removed = await removedIn(folder, known);
		const lying = new Map();
		for (const one of await readdir(`${folder}/media`, { withFileTypes: true }).catch(() => [])) if (one.isFile() && kindOf(one.name)) lying.set(basename(one.name, extname(one.name)), one.name);
		// What clips play, and what lies there without a clip: the person brought that in too.
		const lost = host.message("media.lost", {});
		const wanted = new Map((lost.ok ? lost.got.lost : []).map((one) => [one.id, one]));
		const names = [];
		const shown = new Map();
		const voices = new Map();
		for (const file of new Set([...wanted.keys(), ...lying.keys()])) {
			const { file: disk, name, words = [], facts = {}, bytes, isStaged, credit, link, light, size } = known.get(file) ?? {};
			// It was taken out there, or never came to be.
			if ((isStaged || removed.has(file)) && !wanted.has(file)) continue;
			const more = { ...(credit && { credit }), ...(light && { link, light, size }) };
			// Its name on the disk is its id, unless the other editor says otherwise.
			if (!lying.has(file) && disk && kindOf(disk) && (await there(`${folder}/media/${disk}`))) lying.set(file, disk);
			// What is kept of a file here lies under its id. One that is no such name has none of a clip: it gets another.
			const key = isFileId(file) ? file : hashOf(file).slice(0, 32);
			if (key !== file && wanted.has(file)) {
				out.missing.push(name ?? wanted.get(file).name);
				out.lost.push({ id: file, name: out.missing.at(-1) });
				continue;
			}
			const called = basename(name ?? "", extname(name ?? "")).trim();
			if (called) shown.set(file, called);
			// The recorder there writes WAV. Anybody's file can be called "Voice 2".
			if (RECORDED.test(called) && extname(lying.get(file) ?? "").toLowerCase() === ".wav") voices.set(file, { name: called, long: facts.duration });
			// The name comes from who made the file: it becomes one that every computer takes.
			const ownName = (wish, path) => {
				const named = host.message("media.name", { name: nameOf(wish, path), taken: names });
				names.push(named.ok ? named.got.name : basename(path));
				return names.at(-1);
			};
			if (!lying.has(file)) {
				if (!wanted.has(file)) continue;
				const { name: called, kind, duration } = wanted.get(file);
				out.missing.push(name ?? called);
				out.lost.push({ id: file, name: out.missing.at(-1) });
				if (!name) continue;
				const own = ownName(name, disk ?? name);
				out.gone.push({ id: file, name: own, kind: kindOf(own) ?? kind, duration, ...facts, ...more, ...(bytes && { bytes }), words });
				continue;
			}
			const path = `${folder}/media/${lying.get(file)}`;
			const own = ownName(name ?? wanted.get(file)?.name, path);
			out.files.push({ id: key, name: own, path, bytes: (await stat(path)).size, kind: kindOf(path), duration: wanted.get(file)?.duration, ...facts, ...more, words });
		}
		const { count } = calledByFile(text, shown);
		out.dress = (text) => withSounds(withTakes(calledByFile(text, shown).text, voices), known);
		out.named = { text: out.dress(text), count };
		// Its fonts lie outside of it there, and in the project here: all files of a family, the bold ones too.
		for (const [key, { family, faces: used }] of familiesIn(project.scenes)) {
			const faces = fonts.filter((one) => one.family.toLowerCase() === key);
			// The bold of a family may come with the editor and the plain one not: that text would be drawn bold.
			const lacks = COMES.has(key) ? used.filter((face) => !comesAs({ family, ...face })) : NEEDS_NO_FILE.has(key) ? [] : used;
			if (!faces.length && lacks.length && COMES.has(key)) out.weights = true;
			if (!faces.length && lacks.length && !has(family, lacks)) {
				out.wanted.push({ family, faces: lacks });
				if (!COMES.has(key) && !has(family, [])) out.unfound.push(family);
			}
			for (const { path, bytes } of faces) {
				const named = host.message("media.name", { name: basename(path), taken: names });
				const own = named.ok ? named.got.name : basename(path);
				names.push(own);
				out.files.push({ id: randomUUID(), name: own, path, bytes, kind: "font", words: [] });
			}
		}
	} finally {
		host.dispose();
	}
	return out;
}

/** A moment as the person's own clock had it: "2027-01-01 05:00". */
export function timeOf(moment) {
	const at = new Date(moment);
	return new Date(at - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ");
}

/**
 * Makes the project here out of what `examine` answered. `how` is what becomes of its files: "link" gives them a
 * second name, which takes no room and needs the same drive; "copy" copies them; "use" leaves them where they are,
 * in the other editor's folder. A font is small and lies elsewhere, so it is always copied. `facts(path)` says what a file is.
 * With `again` one whose original changed comes as a second project, which has the time of that change in its name; the
 * first stays as it is. `as` is the id it gets here when its own is not free. With `over` it takes the place of the
 * project `as`, which nobody may have open then. `origin` says more of where it is from, for its owner.json. Answers
 * `{ id, name, how, still }`, `still` the ids of files that are gone there and that the project `as` has still. Null when
 * somebody edited the project `as` meanwhile: then it is as it was.
 */
export async function takeOver(one, { root: asked, how = "link", again = false, as = null, over = false, origin = {}, facts }) {
	const root = slashes(resolve(asked));
	if (one.refused) throw new Refusal("call", `"${one.name}" can't come over: ${one.refused}`);
	const isSecond = again && (one.here === "changed" || !!as);
	let id = as ?? shortOf(one.id);
	for (let n = 1; isSecond && !as && (await there(`${root}/${id}`)); n += 1) id = `${one.id.slice(0, 70)}-again${n > 1 ? `-${n}` : ""}`;
	const to = `${root}/${id}`;
	if (!over && (await there(to))) throw new Refusal("taken", `"${one.name}" is here already.`);
	let called = one.name;
	// Its clips have their names in it. What the original is known by later is the text as it was.
	let { text } = one.named;
	const from = { what: "copy", of: one.id, sum: one.sum ?? hashOf(one.text), stamp: one.stamp, when: Date.now(), folder: one.folder, created: one.created, rest: one.rest, ...(one.damaged && { damaged: one.damaged }), ...origin };
	if (isSecond) {
		const project = JSON.parse(decoder.decode(text));
		called = `${one.name.slice(0, 180)} (${timeOf(one.changed)})`;
		project.metadata = { ...project.metadata, name: called };
		text = Buffer.from(JSON.stringify(project));
	}
	const beside = `${root}/.opened-${randomUUID()}`;
	const bytes = one.files.reduce((sum, file) => sum + file.bytes, 0);
	await mkdir(`${beside}/media`, { recursive: true });
	let still = [];
	try {
		if (how === "copy") {
			const { bavail, bsize } = await statfs(root);
			if (bytes > bavail * bsize - SPARE) throw new Refusal("full", `There is not enough room on the disk for the files of "${one.name}".`);
		}
		const files = [];
		const keepWords = async (id, words) => {
			if (!words.length) return;
			await mkdir(`${beside}/words`, { recursive: true });
			await writeFile(`${beside}/words/${id}.json`, JSON.stringify(words));
		};
		const read = await factsOf(one.files, facts);
		for (const file of one.files) {
			let copied = false;
			const does = file.kind === "font" ? "copy" : how;
			if (does === "link") {
				copied = await link(file.path, `${beside}/media/${file.name}`).then(
					() => true,
					(error) => {
						// Another drive, or one that knows no second names.
						if (["EXDEV", "EPERM", "ENOTSUP", "EOPNOTSUPP", "EISDIR", "ENOSYS", "EMLINK"].includes(error.code)) throw new Refusal("drive", `The files of "${one.name}" can't get a second name here (${error.code}): the folders are on two drives. Copy them, or use them where they are.`);
						throw error;
					},
				);
			} else if (does === "copy") {
				await copyFile(file.path, `${beside}/media/${file.name}`);
				copied = true;
			}
			const { words, path, name, id, duration, kind, size, ...known } = file;
			// The bin has the size of the full video from the start (media/README.md, "A light copy first").
			files.push({ id, name, kind, ...(duration && { duration }), ...known, ...read.get(file), ...size, path: copied ? `${to}/media/${name}` : path, ...(copied && { copied }), ...(words.length && { words: words.length }) });
			await keepWords(id, words);
		}
		// One that is missing has its name for a path, as in a project out of a file (bundle.js).
		for (const { words, size, ...known } of one.gone) {
			files.push({ ...known, ...size, path: known.name, ...(words.length && { words: words.length }) });
			await keepWords(known.id, words);
		}
		// Its texts were thin there: it takes the weights that lie here of the editor's own families (media-http.js).
		if (files.length || one.weights) {
			await mkdir(`${beside}/kept`, { recursive: true });
			await writeFile(`${beside}/kept/media.json`, JSON.stringify({ files, ...(one.weights && { weights: true }) }));
		}
		for (const [name, value] of [["script", one.script && { text: one.script }], ["brief", one.brief]]) {
			if (!value) continue;
			await mkdir(`${beside}/kept`, { recursive: true });
			await writeFile(`${beside}/kept/${name}.json`, JSON.stringify(value));
		}
		await makeProject(beside, text, { from: { ...from, kept: await keptIn(beside) } });
		await takeVersions(one, beside);
		// It shows the project before its first step here.
		if (one.picture) await keepPicture(beside, one.picture, 0);
		// The list says when the project was changed last, and not when it was copied.
		const changed = new Date(one.changed);
		await utimes(`${beside}/project.json`, changed, changed);
		if (over) {
			still = await putOver(beside, to);
			if (!still) return null;
		}
		else if (await there(to)) throw new Refusal("taken", `"${one.name}" is here already.`);
		else await renameSoon(beside, to);
	} finally {
		await rm(beside, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
	}
	return { id, name: called, how, still };
}

/** Puts the earlier versions of the project that `examine` looked at into the folder `to`, as versions.js keeps them, the latest first. Those that can't be opened here stay there. */
async function takeVersions({ versions = [], dress }, to) {
	const list = [];
	const seconds = (duration) => Math.round(duration / 120) / 1000;
	// They lie here as they are, and a small file may hold a very long text.
	let left = LARGEST_TEXT;
	for (const [n, one] of versions.entries()) {
		const text = left > 0 && (await textOf(one, left));
		if (!text) continue;
		left -= text.length;
		const { version, metadata } = JSON.parse(decoder.decode(text));
		if (!OPENS.includes(version)) continue;
		const { label, clips, duration = metadata.duration, draft } = one.said;
		const id = `v${versions.length - n}`;
		await mkdir(`${to}/versions`, { recursive: true });
		await writeFile(`${to}/versions/${id}.json`, dress(text));
		list.push({
			id, at: one.at, kind: one.kind,
			...(typeof label === "string" && label && { label: label.slice(0, 200) }),
			...(duration > 0 && { seconds: seconds(duration) }),
			...(clips >= 0 && { clips }),
			...(typeof draft?.at === "string" && draft.changes > 0 && { draft: { at: draft.at, changes: draft.changes } }),
		});
	}
	if (list.length) await writeFile(`${to}/versions/list.json`, JSON.stringify(list));
}

/** Adds the versions that came in `beside` to those of the project in `to`, each moment once. */
async function joinVersions(beside, to) {
	const came = (await jsonOf(`${beside}/versions/list.json`)) ?? [];
	const were = new Versions({ root: dirname(to) }).list(basename(to));
	const news = came.filter(({ at, kind }) => !were.some((one) => one.at === at && one.kind === kind));
	if (!news.length) return;
	await mkdir(`${to}/versions`, { recursive: true });
	const numbers = (await readdir(`${to}/versions`)).map((name) => Number(/^v(\d+)\.json$/.exec(name)?.[1] ?? 0));
	let last = Math.max(0, ...numbers, ...were.map(({ id }) => Number(id.slice(1))));
	for (const one of news.reverse()) {
		last += 1;
		await renameSoon(`${beside}/versions/${one.id}.json`, `${to}/versions/v${last}.json`);
		one.id = `v${last}`;
	}
	put(`${to}/versions/list.json`, JSON.stringify([...news, ...were].sort((a, b) => (a.at < b.at ? 1 : -1))), { copy: true });
}

/** Each file with what `facts(path, file)` says of it, four at a time: most of them start a program. */
async function factsOf(files, facts) {
	const out = new Map();
	const left = files.values();
	const work = async () => {
		for (const file of left) out.set(file, await facts(file.path, file));
	};
	await Promise.all([1, 2, 3, 4].map(work));
	return out;
}

/** What `keptIn` answers begins with this. Before, it did not count everything that counts now. */
const COUNTS = "2:";

/** What the person can change beside the text of a project, in one word: its files and what they are called, what is said in them, its script and its brief. */
async function keptIn(folder) {
	const [media, script, brief] = await Promise.all(["media", "script", "brief"].map((name) => jsonOf(`${folder}/kept/${name}.json`)));
	const files = (media?.files ?? []).map(({ id, name, path, bytes, duration, words, heard }) => JSON.stringify([id, name, basename(String(path ?? "").replaceAll("\\", "/")), bytes, duration, words, heard]));
	const words = await Promise.all((await wordsIn(folder)).map(async (name) => [name, hashOf(await readFile(`${folder}/words/${name}`))]));
	return COUNTS + hashOf(JSON.stringify([files.sort(), words, script?.text ?? "", brief && [brief.goal, brief.sources]])).slice(0, 16);
}

/** The names of the files with the words of a project, in one order. */
const wordsIn = async (folder) => (await readdir(`${folder}/words`).catch(() => [])).filter((name) => name.endsWith(".json")).sort();

/** Whether anybody changed a project here since it was copied. `from` is what its owner.json says of that. */
export async function isEdited(folder, from) {
	// One that can't be read is not one without steps.
	const log = await readFile(`${folder}/steps.log`).catch((error) => {
		if (error.code !== "ENOENT") throw error;
		return null;
	});
	const { start, records } = readRecords(log);
	if (start?.last > 0 || (log?.length && !start) || records.some(({ k }) => k === "step")) return true;
	// Steps that were put aside (store.js) are work of the person too. And the pair before the last save is there since the
	// first step was saved, also when the log began anew because it was damaged or lost.
	if ((await readdir(folder)).some((name) => /^((steps\.aside|steps\.damaged|project\.damaged)-|(steps|project)\.before\.)/.test(name))) return true;
	if (from.kept?.startsWith(COUNTS)) return from.kept !== (await keptIn(folder));
	// One that was copied before that was written down: by the times.
	const timeOf = (name) => stat(`${folder}/${name}`).then(({ mtimeMs }) => mtimeMs, () => 0);
	const copied = await timeOf("owner.json");
	const names = ["kept/media.json", "kept/script.json", "kept/brief.json", ...(await wordsIn(folder)).map((name) => `words/${name}`)];
	return (await Promise.all(names.map(timeOf))).some((time) => time > copied);
}

/**
 * Lets `change()` put files of a project at another place, or none: that alone is no edit of it. It answers whether what
 * `keptIn` counts is another after it.
 */
export async function unedited(folder, change) {
	const path = `${folder}/owner.json`;
	const from = (await jsonOf(path))?.from;
	const isMine = from?.what === "copy" && !(await isEdited(folder, from).catch(() => true));
	const mtimeMs = isMine ? (await stat(path)).mtimeMs : 0;
	const isOther = change();
	if (!isMine || (!isOther && from.kept?.startsWith(COUNTS))) return;
	const owner = await jsonOf(path);
	owner.from = { ...from, when: from.when ?? mtimeMs, kept: await keptIn(folder) };
	await writeFile(`${path}.new`, `${JSON.stringify(owner)}\n`);
	await renameSoon(`${path}.new`, path);
}

/** Whether the file `mine` is a copy of `other` as it is now: by its length and time, which a copy keeps, or by its bytes. */
async function isCopyOf(mine, other) {
	const [one, two] = await Promise.all([mine, other].map((path) => stat(path).catch(() => null)));
	// Some disks count in steps of two seconds.
	return !!one && !!two && one.size === two.size && (Math.abs(one.mtimeMs - two.mtimeMs) <= 2000 || (await alike(mine, other)));
}

/** Whether two files are one, or the same byte by byte. */
async function isSame(a, b) {
	const [one, other] = await Promise.all([a, b].map((path) => stat(path, { bigint: true })));
	return (one.ino === other.ino && one.dev === other.dev) || (one.size === other.size && (await alike(a, b)));
}

/**
 * Puts a copy that lies in `beside` in the place of the project in `to`, which nobody edited. What is in that folder
 * already stays: its earlier versions play their files, and one that is gone in the other editor is not gone here. Answers
 * the ids of those, and null when somebody edited it while the copy was made: a script is written also when nobody has the
 * project open. Then nothing is changed. The text comes late, and what says whose copy it is last: one that
 * is cut off is done again.
 */
async function putOver(beside, to) {
	const [bin, had] = await Promise.all([beside, to].map((folder) => jsonOf(`${folder}/kept/media.json`)));
	const [came, were] = [bin?.files ?? [], had?.files ?? []];
	const lying = new Map((await readdir(`${to}/media`).catch(() => [])).map((name) => [name.toLowerCase(), name]));
	const ids = new Set(came.map(({ id }) => id));
	const stay = were.filter(({ id }) => !ids.has(id));
	const old = new Map(were.map((one) => [one.id, one]));
	const isGone = (file) => !file.copied && !isAbsolute(file.path);
	const here = new Map();
	for (const file of came) {
		const mine = old.get(file.id);
		if (!mine || isGone(mine) || !(await there(mine.path))) continue;
		if (isGone(file)) here.set(file.id, mine);
		// It lies on another disk, and was copied from there before (elsewhere.js).
		else if (!file.copied && mine.copied && (await isCopyOf(mine.path, file.path))) here.set(file.id, { ...file, path: mine.path, copied: true });
	}
	const taken = new Set([...stay, ...here.values()].map(({ name }) => name.toLowerCase()));
	const files = [];
	const moves = [];
	for (const file of came) {
		if (here.has(file.id)) {
			files.push({ ...here.get(file.id), ...(file.words && { words: file.words }) });
			continue;
		}
		const [ending, path] = [extname(file.name), file.copied && `${beside}/media/${file.name}`];
		let name = file.name;
		let there = false;
		for (let n = 2; ; n += 1) {
			const key = name.toLowerCase();
			// One that is on its way there is another file.
			there = !!path && lying.has(key) && !moves.some((move) => move.name.toLowerCase() === key) && (await isSame(path, `${to}/media/${lying.get(key)}`));
			if (there || (!lying.has(key) && !taken.has(key))) break;
			name = `${basename(file.name, ending)} (${n})${ending}`;
		}
		// A font has a new id each time, and the same one is there already.
		if (there && stay.some((one) => one.kind === "font" && one.name.toLowerCase() === name.toLowerCase())) continue;
		if (path && !there) moves.push({ path, name });
		lying.set(name.toLowerCase(), there ? lying.get(name.toLowerCase()) : name);
		files.push({ ...file, name, ...(path && { path: `${to}/media/${lying.get(name.toLowerCase())}` }) });
	}
	/** What is kept has a copy beside it (outside.js): that of the former one would say the old thing when this one is spoilt once. */
	const putIn = async (from, place) => {
		await rm(`${place}.copy`, { force: true });
		await renameSoon(from, place);
		if (place.startsWith(`${to}/kept/`)) await copyFile(place, `${place}.copy`).catch(() => {});
	};
	await writeFile(`${beside}/kept-media.json`, JSON.stringify({ ...had, ...bin, files: [...files, ...stay] }));
	// All that took time is done, and nothing is written there yet.
	if (await isEdited(to, (await jsonOf(`${to}/owner.json`)).from)) return null;
	await mkdir(`${to}/media`, { recursive: true });
	for (const { path, name } of moves) await renameSoon(path, `${to}/media/${name}`);
	await rm(`${beside}/kept/media.json`, { force: true });
	for (const folder of ["words", "kept"]) {
		const names = await readdir(`${beside}/${folder}`).catch(() => []);
		if (names.length) await mkdir(`${to}/${folder}`, { recursive: true });
		for (const name of names) await putIn(`${beside}/${folder}/${name}`, `${to}/${folder}/${name}`);
	}
	await mkdir(`${to}/kept`, { recursive: true });
	await putIn(`${beside}/kept-media.json`, `${to}/kept/media.json`);
	await joinVersions(beside, to);
	for (const name of await readdir(to)) if (/^picture-/.test(name)) await rm(`${to}/${name}`, { force: true });
	for (const name of await readdir(beside)) if (/^picture-/.test(name)) await renameSoon(`${beside}/${name}`, `${to}/${name}`);
	// It has no step, and would name another text.
	for (const name of ["steps.log", "steps.log.new"]) await rm(`${to}/${name}`, { force: true });
	const owner = await jsonOf(`${beside}/owner.json`);
	owner.from.kept = await keptIn(to);
	await writeFile(`${beside}/owner.json`, `${JSON.stringify(owner)}\n`);
	await renameSoon(`${beside}/project.json`, `${to}/project.json`);
	await renameSoon(`${beside}/owner.json`, `${to}/owner.json`);
	// Those the newer text has no clip for stand in its bin too.
	return [...here.keys(), ...stay.filter((file) => !isGone(file)).map(({ id }) => id)];
}

/** What `examine` answered, as lines for a person. */
export function said(one) {
	const lines = [`${one.name}  (${one.id}, changed ${one.changed.slice(0, 16).replace("T", " ")} UTC)`];
	const mb = (bytes) => `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB`;
	if (one.refused) return [...lines, `  CAN'T COME OVER: ${one.refused}`];
	if (one.here) lines.push(one.here === "same" ? "  is here already, and the original did not change since" : "  is here already, as it was before: the original changed since it was copied");
	const worded = one.files.filter((file) => file.words.length).length;
	lines.push(`  ${one.files.length} file(s), ${mb(one.files.reduce((sum, file) => sum + file.bytes, 0))}${worded ? `, ${worded} with their words` : ""}${one.script ? ", its script" : ""}${one.brief ? ", its brief" : ""}${one.versions.length ? `, ${one.versions.length} earlier version${one.versions.length === 1 ? "" : "s"}` : ""}`);
	if (one.damaged) lines.push(`  ITS FILE IS DAMAGED there: its latest version comes, of ${timeOf(one.damaged)}`);
	if (one.named?.count) lines.push(`  ${one.named.count} clip(s) are called by their file, as they were shown there`);
	if (one.left.length) lines.push(`  stays there only: ${one.left.join(", ")}`);
	if (one.missing.length) lines.push(`  MISSING there too: ${one.missing.map((name) => `"${name}"`).join(", ")}`);
	if (one.unknown.length) lines.push(`  NOT DRAWN here, but kept in the file: ${one.unknown.join(", ")}`);
	if (one.unfound.length) lines.push(`  FONT NOT FOUND: ${one.unfound.map((family) => `"${family}"`).join(", ")}. Its texts are drawn in another one until you add the file. Copying the project asks Google Fonts for it, by this name alone. --rules FOLDER names a folder that has "fonts" in it`);
	for (const { at, was, now } of one.changes.slice(0, MOST)) lines.push(`  CHANGED ${at}: ${was} becomes ${now}`);
	if (one.changes.length > MOST) lines.push(`  … and ${one.changes.length - MOST} more`);
	if (!one.missing.length && !one.unknown.length && !one.unfound.length && !one.changes.length) lines.push("  nothing is lost or changed");
	return lines;
}
