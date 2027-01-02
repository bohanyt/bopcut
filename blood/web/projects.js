// Opens projects, and saves the open one. A project is a file the person edits alone, or one of a
// server, which everybody who has it open edits together: this tab is then one of its writers.
import {
	newHost,
	onFrame,
	onMade,
	onStartedAgain,
	openText,
	projectHost,
	projectText,
	report,
	send,
	shut,
	use,
	wake,
	where,
} from "./bridge.js";
import { readAgain } from "./back.js";
import { holdClose } from "./before-close.js";
import { familiesIn } from "./fonts/fonts.js";
import { putBack, take } from "./host/keep.js";
import { leftBy, Waiting } from "./left.js";
import { media } from "./media.js";
import { asKnown, isForServer, openFile, openOrRemake } from "./open-file.js";
import { inWords, refusedFor } from "./refusals.js";
import { download, saveAs } from "./save-as.js";
import { sendFile as sendTo } from "./send-file.js";
import { isTemplateFile, takeTemplate } from "./templates.js";
import { withTool } from "./tools.js";
import { changing, isUpdating, lookForUpdate, onUpdate } from "./updates.js";
import { onlyInstalled, say, titleOf } from "./words.js";

/** Characters that no name of a file can have. */
const NOT_IN_NAMES = /[\\/:*?"<>|\p{Cc}]+/gu;
export const fileNameOf = (title) => title.replace(NOT_IN_NAMES, " ").replace(/\s+/g, " ").trim() || "project";
/** About a step of the person that the server or another writer's step undid. */
const ABOUT_STEP = {
	refused: ["was taken back", "dibatalkan"],
	setAside: ["was set aside", "disisihkan"],
	openLost: ["could not go on", "tidak bisa dilanjutkan"],
};

/** The step of somebody else that came last, `{ writer, body }`: what it says of the person's own steps is told right after it. */
let lastStep = null;
/** Who deleted the clip a step of the person was about, in a line, or "" when that is not why it can't be done. */
function deletedBy(english) {
	const id = /^there is no clip "(.+)"$/i.exec(english)?.[1];
	if (!id || !lastStep) return "";
	const { writer, by, back } = JSON.parse(new TextDecoder().decode(lastStep.body));
	const clip = back?.find(({ do: does, clip, value }) => does === "insertClip" && (clip ?? value)?.id === id);
	if (!clip) return "";
	const { name, params } = clip.clip ?? clip.value;
	const called = String(params?.content || name || say("This clip", "Klip ini")).replace(/\s+/g, " ").slice(0, 40);
	if (!writer.startsWith("agent")) return say(`"${called}" was deleted in another window`, `"${called}" dihapus di jendela lain`);
	const who = by || "AI";
	return say(`${who} deleted "${called}". Undo brings it back`, `${who} menghapus "${called}". Urungkan untuk mengembalikannya`);
}

/** What a seat tells when a step of the person is not in the project any more, and how often it did. */
const TAKEN_BACK = new Set(["refused", "setAside", "dropped"]);
let takenBack = 0;

/** This tab's place at the project of a server (server/seat.js), and where that is. */
let seat = null;
let shared = null;
/** Keeps its steps that wait for the server where another tab finds them (left.js). */
let waiting = null;
holdClose("steps", () => !!seat?.host.pending.size);
/** What keeps the open project in the browser on a page without a server (alone/keep.js), or null. */
let keeper = null;
export const keptBy = (one) => void (keeper = one);
export const keptHere = () => keeper;
/** The line that stays while the server can't be heard or can't write. */
let trouble = null;

/**
 * Opens the text of a project file, to be edited alone. The open project stays when the file can't
 * be opened, and the page says why. `files` are the project's media, as `media.add` takes them.
 */
export async function openProject(text, files = []) {
	if (keeper && !(await keeper.rest())) return false;
	const opened = await openText(text);
	if (!opened.ok) {
		send({ kind: "note", text: `${say("Can't open the project.", "Proyek ini tidak bisa dibuka.")} ${inWords(opened.why)}` });
		return false;
	}
	leave();
	media.clear();
	addFiles(files);
	return true;
}

/** Why a file did not come in, in a line. */
export const cannotOpen = (name, error) => `${say(`Can't open ${name}`, `${name} tidak bisa dibuka`)}: ${error.message}`;

/** Files that hold a project: its text, or the project with its media, which the server opens. */
export const isProjectFile = (file) => /\.(json|bopcut)$/i.test(file.name);

/** Opens such a file in place of the open project. Answers whether it did. */
export async function openProjectFile(file) {
	// It has the ending of a project's text too.
	if (isTemplateFile(file)) {
		takeTemplate(file);
		return false;
	}
	if (!/\.bopcut$/i.test(file.name)) return openProject(await file.text());
	if (keeper) return keeper.openFile(file);
	try {
		const { id, fonts } = await sendFile(`${projectsAddress()}/file`, file);
		location.search = `?shared=${encodeURIComponent(id)}${fonts ? "&fonts=1" : ""}`;
		return true;
	} catch (error) {
		send({ kind: "note", text: cannotOpen(file.name, error) });
		return false;
	}
}

/** What this tab remembers, or null where the browser lets a page keep nothing: even asking for it fails there. */
const storage = (() => {
	try {
		return sessionStorage;
	} catch {
		return null;
	}
})();

/** Where this page's server has all of its projects. */
export const projectsAddress = () => new URL("../projects", location.href).href;

/** Where it has the person's own templates, or one of them (server/templates-http.js). */
export const templatesAddress = (id) => new URL(`../templates${id ? `/${encodeURIComponent(id)}` : ""}`, location.href).href;

/**
 * Opens the project `id` of this page's server, with everybody else who has it open. The steps
 * are under `base`. The open project stays until the server's is there. `there` is called when it is, before its
 * files are known, and `failed` with the reason when it does not open.
 */
export async function openShared(id, base = new URL("../steps", location.href).pathname, { there, failed } = {}) {
	// They run in a page too, and are the server's: a page without one never loads them.
	const [{ Seat }, { httpLink }] = await Promise.all([
		import("../server/seat.js"),
		import("../server/link.js"),
	]);
	const host = await newHost();
	// What the page before this one had not sent yet, when the editor changed to another version.
	const own = take(storage, id);
	// The page may be loaded once more before anybody has it.
	coming = own && { seat: { keep: () => putBack(storage, id, own) }, id };
	// Or what a tab that is gone could not send any more: that counts more than the history of a page that owes nothing.
	const left = own?.steps.length ? null : await leftBy(id, (writer) => !!navigator.locks && holdName(`${id} ${writer}`));
	const found = left ?? own;
	const writer = await ownName(id, found?.writer);
	// A tab that was made twice while it showed another page remembers the same as the first: that one goes on with it.
	const kept = found?.writer === writer ? found : null;
	const joining = new Seat({
		host,
		link: httpLink(base, id),
		writer,
		kept,
		mode: "forced",
		onTell: (told) => hear(joining, told),
		onStep: (step) => {
			lastStep = step;
			if (joining === seat) for (const listener of stepListeners) listener(step);
		},
		onSend: () => waits.waits(),
	});
	const waits = new Waiting(joining, id);
	coming = kept && { seat: joining, id };
	try {
		await joining.join();
	} catch (error) {
		coming = null;
		// They are there for the next try.
		if (kept) joining.keep(storage, id);
		shut(host.module?.window);
		setTrouble(null);
		send({ kind: "note", text: `${say("Can't open the project.", "Proyek ini tidak bisa dibuka.")} ${error.message}` });
		failed?.(error.message);
		return false;
	}
	coming = null;
	leave();
	seat = joining;
	shared = { id, base };
	waiting = waits;
	if (kept) waits.tookOver();
	else if (joining.host.pending.size) waits.waits();
	use(host);
	comeBack(id);
	if (left && joining.host.pending.size) send({ kind: "note", text: say("Changes that were not stored before are here again.", "Perubahan yang tadi belum tersimpan sudah ada lagi.") });
	there?.();
	media.clear();
	media.coming = takeFiles();
	await media.coming;
	media.coming = null;
	return true;
}

/** A seat that is given what the page before this one kept, until its project is there. */
let coming = null;
// A page that is loaded again, or comes back to the project in this tab, goes on with its history and with what the
// server has not heard of yet. Nothing of it is written while the person works.
addEventListener("pagehide", () => {
	// What is being typed is done now.
	document.activeElement?.blur();
	if (seat && shared) seat.keep(storage, shared.id);
	waiting?.keep();
	if (coming) coming.seat.keep(storage, coming.id);
});
// The browser had this very page waiting: it has all of it itself.
addEventListener("pageshow", ({ persisted }) => persisted && shared && take(storage, shared.id));

const placeOf = (id) => `editor.place.${id}`;

/** Loads the page again after an update, with what the server has not heard of yet. False when that can't be kept. */
function leaveForUpdate() {
	// What is being typed is done now.
	document.activeElement?.blur();
	if (seat && shared) {
		const place = JSON.stringify(where());
		const owes = seat.host.pending.size > 0;
		if (!seat.keep(storage, shared.id) && owes) return false;
		try {
			sessionStorage.setItem(placeOf(shared.id), place);
		} catch {
			// No room: it opens at the beginning.
		}
	}
	location.reload();
	return true;
}

/** Back to where the person was before that. */
function comeBack(id) {
	try {
		const place = JSON.parse(sessionStorage.getItem(placeOf(id)) ?? "null");
		sessionStorage.removeItem(placeOf(id));
		if (place) send(place);
	} catch {
		// Another version may have written it another way.
	}
}

onUpdate(() => {}, { leave: leaveForUpdate, line: (line) => setTrouble(line), again: () => seat?.settled({ quiet: false }), note: (text) => send({ kind: "note", text }) });
lookForUpdate();

/** Who wants to hear what the server's list of the files says: `listener(files, project)`. */
const hearers = [];
export const onFiles = (listener) => void hearers.push(listener);

/** The files that were taken out and can come back, as the server's list says: `[{ id, family }]`; and the list beside them. */
const removed = { of: null, list: [], files: [] };
/** The step that was looked at, and the look that waits. */
let looked = "";
let look = 0;
// A step back can bring a clip whose file was taken out after it was deleted.
onFrame(({ state }) => {
	if (!shared || removed.of !== shared || !removed.list.length) return;
	const now = `${state.opened} ${state.revision}`;
	if (now === looked) return;
	looked = now;
	clearTimeout(look);
	look = setTimeout(() => removed.of === shared && comesBack(lostAmong(removed.files)), 60);
});

/** Brings the removed files back that clips use again, out of those that are `lost`. Answers the ids of what comes. */
function comesBack(lost) {
	if (!removed.list.length) return [];
	const worn = removed.list.some(({ family }) => family) ? familiesIn(projectText()).map((family) => family.toLowerCase()) : [];
	const comes = removed.list.filter(({ id, family }) => lost.some((file) => file.id === id) || (family && worn.includes(family.toLowerCase()))).map(({ id }) => id);
	const ids = comes.filter((id) => !media.returning.has(id));
	if (ids.length) {
		for (const id of ids) media.returning.add(id);
		askMedia({ do: "back", media: ids })
			.catch((error) => send({ kind: "note", text: error.message }))
			.finally(() => ids.forEach((id) => media.returning.delete(id)));
	}
	return comes;
}

/** What the server's list said of each file, for the open project (`of`): `{ stamp, isLight, version }` by id. */
const stamped = { of: null, files: new Map() };

/**
 * Takes the files of the server's project that this tab does not have yet, and those that are others now: their names and lengths.
 * The bytes come when something shows or plays them. An older server has no list, and the bin is empty then.
 */
async function takeFiles() {
	const from = shared;
	if (!from) return;
	const address = addressAt("media");
	let files = [];
	let shelf = [];
	let out = [];
	let isListed = false;
	try {
		const response = await fetch(address, { cache: "no-store" });
		isListed = response.ok;
		if (isListed) ({ files = [], fonts: shelf = [], removed: out = [] } = await response.json());
	} catch {
		// The seat says that the server can't be reached.
	}
	if (from !== shared) return;
	const lost = isListed ? lostAmong(files) : [];
	if (isListed) Object.assign(removed, { of: from, list: out, files });
	const comes = isListed ? comesBack(lost) : [];
	const gone = [...files.filter((file) => file.missing), ...lost.filter(({ id }) => !comes.includes(id))];
	const at = (id) => new URL(`${address}/${encodeURIComponent(id)}`, location.href).href;
	const others = new Set();
	if (stamped.of !== from) Object.assign(stamped, { of: from, files: new Map() });
	const urlOf = (id) => {
		const version = stamped.files.get(id)?.version;
		return version ? `${at(id)}?v=${version}` : at(id);
	};
	if (isListed) {
		for (const { id, stamp, light, missing } of files) {
			const known = stamped.files.get(id);
			// The full version of a small copy is the same recording: who reads the copy goes on with it.
			const isOther = known && known.stamp !== stamp && !(known.isLight && !light);
			stamped.files.set(id, { stamp, isLight: !!light, version: isOther ? stamp : (known?.version ?? "") });
			// It comes again below, in its place and with another address: nothing that was read of the old one is taken for it.
			if (isOther && !missing) others.add(id);
		}
		shelf = shelf.map((font) => ({ ...font, url: `${at(font.id)}?v=${encodeURIComponent(font.stamp)}` }));
		if (JSON.stringify(shelf) !== JSON.stringify(media.shelf)) {
			media.shelf = shelf;
			media.changes++;
		}
		const there = new Map(files.filter((file) => !file.missing).map((file) => [file.id, file]));
		const renamed = [];
		for (const { info } of media.all())
			if (!there.has(info.id)) media.remove(info.id);
			else {
				media.learn(info.id, saysIn(there.get(info.id)), !!there.get(info.id).small);
				if (there.get(info.id).name !== info.name) renamed.push(media.rename(info.id, there.get(info.id).name));
			}
		if (renamed.length) send({ kind: "media", list: renamed });
		for (const one of hearers) one(files, from);
	}
	const named = (list) => JSON.stringify(list.map(({ id, name }) => [id, name]));
	if (named(gone) !== named(media.gone)) {
		media.gone = gone;
		media.changes++;
	}
	addFiles(
		files
			.filter((file) => !file.missing && (others.has(file.id) || !media.get(file.id)))
			.map((file) => ({ ...file, ...saysIn(file) }))
			.map(({ id, name, kind, duration, width, height, fps, audio, credit, words, unheard, small, original, family, weight, italic, for: role }) => ({
				id,
				name,
				what: kind === "audio" ? "sound" : kind,
				seconds: duration,
				width,
				height,
				fps,
				silent: kind === "video" && audio === 0,
				sounds: audio,
				credit,
				words,
				unheard,
				light: !!small,
				original,
				role,
				font: kind === "font" ? { family, weight, italic } : undefined,
				url: urlOf(id),
			})),
	);
}
/** The files that clips play and the server's list does not know: an old project came without them. */
function lostAmong(files) {
	const answer = seat?.message("media.lost", { kept: { files } });
	return (answer?.ok ? answer.got.lost : []).map((file) => ({ ...file, lost: true }));
}

/**
 * Of a file that can have words: how many are known, and whether some of it was not listened to yet. The stretches in `heard`
 * are in order; words without any are somebody's who wrote down all of it.
 */
function saysIn({ kind, words, heard, duration }) {
	if (kind !== "video" && kind !== "audio") return { words: undefined, unheard: undefined };
	const isWhole = heard?.length ? heard[0][0] <= 0.5 && !(heard[0][1] < duration - 0.5) : words > 0;
	return { words: Number(words) || 0, unheard: !isWhole };
}

/** The id of the open project: the server's, or that in its file. */
export const openId = () => shared?.id ?? keeper?.id ?? JSON.parse(projectText()).metadata?.id ?? "";

/** The files of the open project as `{ id, name }`, as the server has them now. */
export async function filesThere() {
	if (!shared) return media.all().map(({ info }) => ({ id: info.id, name: info.name }));
	const response = await fetch(addressAt("media"), { cache: "no-store" });
	const { files } = await response.json();
	return files.filter((file) => !file.missing);
}

/** Where the server has something of the open project: "media", "given". */
const addressAt = (what) => `${shared.base.replace(/[^/]*$/, what)}/${encodeURIComponent(shared.id)}`;

/** The address of what the server has of the project. Null for a project that is edited alone. */
export const serverRoot = (what) => (shared ? addressAt(what) : null);

/** The address of `rest` under it. Null for a project that is edited alone. */
export const serverAddress = (what, rest) => (shared ? `${addressAt(what)}/${rest}` : null);

export const isShared = () => !!shared;

/** Why something can't be done that only a server does, for a project it does not have. */
export const serverOnly = () => (keeper ? onlyInstalled("This works", "Ini") : say("Only a project on the server can do this.", "Ini cuma bisa untuk proyek di server."));

/** Where the server has the folders the person opened. */
export const folderAddress = () => (shared ? new URL(shared.base.replace(/[^/]*$/, "folders"), location.href).href : null);

/** Says how far something is that the server fetches: `part` is a share. */
const tellFar = ({ part }) => send({ kind: "note", text: `${say("Fetching", "Mengambil")}${part > 0 ? ` ${Math.floor(part * 100)}%` : ""}` });

/**
 * Does a message of the package `media` for the open project, and answers what it gave. While the server still
 * fetches from a link, `tell({ part, left, bytes })` hears how far that is and it is asked again, as long as
 * `goesOn` says so. Null when another project was opened before it was there.
 */
export const askMedia = (fields, how) => withTool(() => askOnce(fields, how));

async function askOnce(fields, { tell = tellFar, goesOn = () => true } = {}) {
	const from = shared;
	const address = addressAt("media");
	for (;;) {
		const response = await fetch(address, { method: "POST", body: JSON.stringify(fields) });
		const answer = await response.json();
		// Which files a missing one may be (again.js).
		if (!answer.ok) throw Object.assign(refusal(answer.why), answer.may && { may: answer.may, was: answer.was, unfit: answer.unfit });
		if (from !== shared) return answer.fetching ? null : answer;
		if (!answer.fetching) {
			await takeFiles();
			return answer;
		}
		if (!goesOn()) throw refusal("");
		tell(answer.fetching);
	}
}

/**
 * Takes a file of this computer into the open project, and answers it as `media.get` does. A server's project gets
 * a copy, and everybody who has it open the file; what came of it can be of another kind. Null when another project was opened meanwhile.
 * `role` says what a file is for that is no material of the person, as `"for"` of `media.add`. `once` and `group`: see `bring`.
 */
export async function takeIn(given, role, once = false, group = null) {
	const project = report()?.opened;
	const file = await asKnown(given);
	const there = once && !shared ? media.get(await keeper?.same(file)) : null;
	if (there) return { ...there, isSame: true };
	const opened = shared && isForServer(file) ? {} : await (shared ? openOrRemake : openFile)(file);
	const isSame = () => report()?.opened === project;
	if (!shared) {
		let took = opened;
		if (isSame()) addFiles([(took = keeper?.took(opened, file) ?? opened)]);
		else URL.revokeObjectURL(opened.url);
		return isSame() ? media.get(took.id) : null;
	}
	if (opened.url) URL.revokeObjectURL(opened.url);
	const { width, height } = opened;
	const duration = opened.what === "image" ? 0 : opened.seconds;
	const facts = Object.entries({ name: file.name, duration, width, height, for: role, once: once ? 1 : 0 }).filter(([, value]) => value);
	const made = opened.remake ? await remade(file, group) : await sendFile(`${addressAt("media")}?${new URLSearchParams(facts)}`, file);
	if (!isSame()) return null;
	await takeFiles();
	const taken = media.get(made.media) ?? null;
	return taken && made.same ? { ...taken, isSame: true } : taken;
}

/** One that is made into another first has a line at the edge, where it can be stopped. */
async function remade(file, group) {
	const [address, { coming }, { remake }] = [addressAt("media"), await import("./coming.js"), await import("./remake.js")];
	let isStopped = false;
	const row = coming(file.name, () => (isStopped = true));
	row.far(say("waiting", "menunggu"));
	try {
		return await withTool(() => remake(address, file, { far: row.far, isStopped: () => isStopped }), group);
	} finally {
		row.gone();
	}
}

/** Makes a file of the project anew out of the one it was made of. */
export async function makeAgain(id, name) {
	const [address, { coming }, { remakeAgain }] = [addressAt("media"), await import("./coming.js"), await import("./remake.js")];
	let isStopped = false;
	const row = coming(name, () => (isStopped = true));
	try {
		await withTool(() => remakeAgain(address, id, { far: row.far, isStopped: () => isStopped }));
		await takeFiles();
	} finally {
		row.gone();
	}
}

/**
 * As `takeIn`, for a file the person brings: one with the same name and bytes as one of the project is not kept twice. Then the
 * one that is there is answered, with `isSame`. `group`: an object that files which came together share (`withTool`).
 */
export const bring = (file, group) => takeIn(file, undefined, true, group);

/** What is said then. */
export const sameIn = (names) => say(`Already in Media, so that one is used: ${names.join(", ")}`, `Sudah ada di Media, jadi yang itu dipakai: ${names.join(", ")}`);

/**
 * Takes a file of this computer for the missing one `id`, and answers what `askMedia` does for `found`. One that is not
 * surely the same fails with what differs, and is taken with `over`. Null when another project was opened meanwhile.
 */
export async function giveFor(id, given, over = false) {
	const project = report()?.opened;
	const isSame = () => report()?.opened === project;
	const file = await asKnown(given);
	// What the browser can't read the server may.
	const opened = shared ? (isForServer(file) ? {} : await openFile(file).catch(() => ({}))) : await openFile(file);
	if (!shared) {
		try {
			if (!isSame()) return null;
			addFiles([keeper.gave(opened, file, id, over)]);
			return {};
		} catch (error) {
			URL.revokeObjectURL(opened.url);
			throw error;
		}
	}
	if (opened.url) URL.revokeObjectURL(opened.url);
	const { width, height } = opened;
	const duration = opened.what === "image" ? 0 : opened.seconds;
	const was = media.gone.find((one) => one.id === id);
	const kind = opened.what === "sound" ? "audio" : opened.what;
	// Asked before it is sent: a large one takes its time, and would be sent once more afterwards.
	if (!over && was?.kind === kind && was.bytes > 0 && was.bytes !== file.size) throw Object.assign(Error(say("This is another file", "Ini file lain")), { was, may: [{ name: file.name, kind, duration, width, height, bytes: file.size, over: true }] });
	const facts = Object.entries({ name: file.name, duration, width, height, found: id, over: over ? 1 : 0 }).filter(([, value]) => value);
	const made = await sendFile(`${addressAt("media")}?${new URLSearchParams(facts)}`, file);
	if (!isSame()) return null;
	await takeFiles();
	return made;
}

/** Puts the mask of a cutout into the server's project, and answers its id. It is no file of the bin. */
export async function keepMask(file, { name, seconds, width, height }) {
	if (!shared) throw Error(serverOnly());
	const facts = { name, width, height, for: "mask", ...(seconds > 0 && { duration: seconds }) };
	const { media: id } = await sendFile(`${addressAt("media")}?${new URLSearchParams(facts)}`, new File([file], name));
	return id;
}

/** Sends a file to the server. A large one says how far it is. */
async function sendFile(address, file) {
	let told = Date.now();
	let said = false;
	const far = (part) => {
		if (Date.now() - told < 1000) return;
		told = Date.now();
		said = true;
		send({ kind: "note", text: `${file.name}: ${Math.floor(part * 100)}%` });
	};
	const away = say("the server can't be reached", "server tidak bisa dihubungi");
	try {
		return await withTool(() => sendTo(address, file, { far, away }));
	} finally {
		if (said) send({ kind: "note", text: "" });
	}
}

/**
 * What a message needs from outside the project, filled in by the server: `{ fields, after, brought }` (`POST /given`).
 * A project edited alone has only the date. Fails with the reason when something is missing. While the server
 * still fetches something for it, it is asked again, as long as `goesOn` says so.
 */
export const givenBy = (name, fields, goesOn, told) => withTool(() => givenOnce(name, fields, goesOn, told));

async function givenOnce(name, fields = {}, goesOn = () => true, told = null) {
	if (!shared) {
		const now = name.startsWith("scenes.") ? { now: new Date().toISOString() } : {};
		return { fields: { ...now, ...fields } };
	}
	const from = shared;
	for (;;) {
		const response = await fetch(addressAt("given"), { method: "POST", body: JSON.stringify({ do: name, ...fields }) });
		const answer = await response.json();
		if (!answer.ok) throw response.status < 500 ? refusal(answer.why) : refusedFor(answer.why);
		if (answer.stopped) throw refusal(answer.stopped);
		if (!answer.fetching) return answer;
		const { part } = answer.fetching;
		const far = part > 0 ? ` ${Math.floor(part * 100)}%` : "";
		if (told) told(part ?? 0);
		else send({ kind: "note", text: say(`Fetching${far}`, `Mengambil${far}`) });
		await new Promise((done) => setTimeout(done, 500));
		if (from !== shared || !goesOn()) throw refusal("");
	}
}

/** The same will be answered the next time. Anything else that fails may be a server that is away. */
const refusal = (why) => refusedFor(why, { refused: true });

/**
 * Sends a message as the person's step, with what it needs from outside, and answers what it gave. Fails with the
 * reason when it is refused: `error.refused`. The files of a server's project are the server's: it does what is about them.
 */
export async function post(name, fields, goesOn) {
	if (shared && name.startsWith("media.")) return askMedia({ do: name.slice("media.".length), ...fields });
	const { fields: filled, after } = await givenBy(name, fields, goesOn);
	const answer = seat ? seat.message(name, filled, after) : projectHost().message(name, filled, after, "forced");
	wake();
	if (!answer.ok) throw refusal(answer.why);
	// Whoever asks for a list next finds in it what was kept.
	await giveBack(name, answer.got);
	return answer.got;
}

/**
 * Rejects the edit of an agent that this note asks about. What the agent did is taken back in the same step of the
 * person, so one undo has it again. Answers "back"; or why it stays in the film: "changed" when the same was changed
 * after it, "unknown" when it is not known which steps it was. Then the agent is told to take it back.
 */
export async function rejectEdit(scene, note) {
	const fields = { scene, note, person: true };
	let stays = "unknown";
	if (seat) {
		const from = seat;
		await from.settled();
		const response = await fetch(addressAt("given"), { method: "POST", body: JSON.stringify({ do: "review.reject", note, back: true }) });
		const answer = await response.json();
		if (from !== seat) throw refusal("");
		stays = answer.stays ?? "unknown";
		if (answer.edits) {
			seat.begin("Reject edit");
			const done = seat.again(answer.edits).ok && seat.message("review.reject", { ...fields, undone: true }).ok;
			if (done) seat.end();
			else seat.cancel();
			wake();
			if (done) return "back";
			stays = "changed";
		}
	}
	await post("review.reject", fields);
	return stays;
}

/** What a message gave back to be kept beside the project goes to the server. Resolves when it is there. */
export async function giveBack(name, { kept, library, keep_template } = {}) {
	if (!shared || (kept === undefined && library === undefined && keep_template === undefined)) return;
	await fetch(addressAt("given"), { method: "POST", body: JSON.stringify({ do: name, got: { kept, library, keep_template } }) }).catch(() => {});
}

/** Takes files out again that the server brought in for a step that came to nothing (`"brought"` of `/given`). */
export async function takeBack(ids) {
	// One that somebody's clip plays by now stays: the server refuses it.
	for (const media of ids) await askMedia({ do: "media.remove", media }).catch(() => {});
}

/** The names this page holds, as long as it is there. */
const names = new Set();
/** How long a page that is loaded again waits for the one before it to let go of their name, in milliseconds. */
const LEAVES = 3000;

/**
 * This tab's name among the writers of a project. It stays the same when the page loads again. A tab that was duplicated
 * has all the first one remembers, its name too, and the steps of one would be taken for those of the other: a name that
 * another page holds is not taken.
 */
async function ownName(id, kept) {
	const key = `editor.writer.${id}`;
	let name = kept;
	try {
		name ??= sessionStorage.getItem(key);
	} catch {
		// No storage: a new name every time.
	}
	// What was kept is of that name, and only one page gets it: the one before is just leaving, or is not leaving at all.
	if (!name || !(await holdName(`${id} ${name}`, kept && LEAVES))) {
		name = `tab-${crypto.randomUUID().slice(0, 8)}`;
		await holdName(`${id} ${name}`);
	}
	try {
		sessionStorage.setItem(key, name);
	} catch {
		// As above.
	}
	return name;
}

/** Holds a name until the page is gone. False when another page has it, after `patience` milliseconds. */
function holdName(name, patience = 0) {
	if (!navigator.locks || names.has(name)) return true;
	return new Promise((got) => {
		const how = patience ? { signal: AbortSignal.timeout(patience) } : { ifAvailable: true };
		const hold = (lock) => {
			if (lock) names.add(name);
			got(!!lock);
			return lock && new Promise(() => {});
		};
		navigator.locks.request(`editor.writer ${name}`, how, hold).catch(() => got(false));
	});
}

/** Lets go of the server's project, before another one opens. */
function leave() {
	waiting?.end();
	waiting = null;
	seat?.leave();
	seat = null;
	shared = null;
	setTrouble(null);
	// What is known of its files is not about the next one.
	for (const one of hearers) one([], null);
}

/** Asks the server again what files and fonts there are, where a server has the project. */
export const lookAgain = () => takeFiles();

/** Calls `listener(got)` when an agent asks for what only an open page can do: `got` is the answer with its `needs`. */
export function onAsked(listener) {
	askers.add(listener);
}
const askers = new Set();

/** What a seat has to tell the person. */
function hear(from, { kind, why: english, label, got }) {
	if (seat && from !== seat) return;
	// Somebody brought a file in, or took one out.
	if (kind === "files") return void takeFiles();
	if (kind === "asks") {
		for (const listener of askers) listener(got);
		return;
	}
	if (kind === "update") return void changing({ told: true });
	// The server that is heard again may be another version.
	if (kind === "newer" || kind === "online") lookForUpdate();
	if (kind === "online") readAgain();
	// The window of the earlier versions asks when it opens, and the page says itself that it is connected again.
	if (kind === "script" || kind === "online") for (const listener of scriptListeners) listener();
	if (kind === "brief" || kind === "online") for (const listener of briefListeners) listener();
	if (kind === "ai" || kind === "online") for (const listener of aiListeners) listener();
	if (["versions", "script", "brief", "ai", "online", "newer"].includes(kind)) return;
	// It is away because it changes, and `changing` says so.
	if (isUpdating() && ["offline", "build", "loaded"].includes(kind)) return;
	if (kind === "build") lookForUpdate();
	if (TAKEN_BACK.has(kind)) takenBack += 1;
	const why = inWords(english);
	if (kind === "offline" || kind === "trouble") {
		setTrouble(why);
		// The seat finds its way back by itself.
		if (kind === "offline")
			setTimeout(() =>
				from.settled({ quiet: false }).then(
					() => {
						// Heard again, and the disk may be full all the same.
						if (from !== seat || !trouble || from.trouble) return;
						setTrouble(null);
						send({ kind: "note", text: say("Connected again.", "Tersambung lagi.") });
					},
					() => {},
				),
			);
		return;
	}
	if (kind === "fine") setTrouble(null);
	// It stopped for good: another version, a project that is gone.
	if (from.stopped) setTrouble(why);
	const about = ABOUT_STEP[kind];
	const deleted = about && deletedBy(english);
	if (deleted) return void send({ kind: "note", text: deleted });
	send({ kind: "note", text: about ? `"${label}" ${say(...about)}. ${why}` : why });
}

function setTrouble(line) {
	trouble = line;
	let box = document.getElementById("link");
	if (!line) {
		box?.remove();
		return;
	}
	if (!box) {
		box = document.createElement("p");
		box.id = "link";
		box.setAttribute("role", "status");
		document.body.append(box);
	}
	box.textContent = line;
}

/** Calls `listener()` when somebody else kept another script, and after a lost connection. */
export const onScript = (listener) => void scriptListeners.add(listener);
const scriptListeners = new Set();
/** The same for the brief. */
export const onBrief = (listener) => void briefListeners.add(listener);
const briefListeners = new Set();
/** The same for what a program with an AI does here. */
export const onAi = (listener) => void aiListeners.add(listener);
const aiListeners = new Set();

/** Calls `listener({ writer, body })` with each step of the server's log, before it is done in this page. */
export const onStep = (listener) => void stepListeners.add(listener);
const stepListeners = new Set();

/** Why the server does not take what is changed, or null. */
export const troubleNow = () => trouble;

/** For the checks: the seat at the server's project, when there is one. */
export const sharedSeat = () => seat;

/** Waits until the server has every step made so far. False when it took one back, or another project was opened. */
export async function stepsTaken() {
	if (!seat) return true;
	const [from, before] = [seat, takenBack];
	await from.settled();
	return from === seat && takenBack === before;
}

// What the editor changed by itself goes to the server like the host's own answers.
onMade((answer) => seat?.sent(answer));
onStartedAgain(({ lost }) => {
	// The new window has not heard of the files.
	const list = media.all().map((file) => file.info);
	if (list.length) send({ kind: "media", list });
	// The journal did not play: the server has the project.
	if (lost && shared) openShared(shared.id, shared.base);
});

/** Tells the interface about files of the open project. */
export function addFiles(files) {
	const list = files.map((file) => media.add(file));
	if (list.length) send({ kind: "media", list });
}

/**
 * Opens the project in a folder of the same server: `project.json`, and `media.json` with a list of
 * `{ id, name, what, seconds, file }`, where `file` is in that folder.
 */
export async function openFolder(address) {
	const folder = new URL(address.replace(/\/?$/, "/"), location.href);
	if (folder.origin !== location.origin)
		throw Error("The project is on another server");
	const load = async (name) => {
		const response = await fetch(new URL(name, folder));
		if (!response.ok) throw Error(`There is no ${name} in ${folder.pathname}`);
		return response;
	};
	const [text, files] = await Promise.all([
		load("project.json").then((response) => response.text()),
		load("media.json").then((response) => response.json()),
	]);
	const list = files.map(({ file, ...rest }) => ({
		...rest,
		url: new URL(file, folder).href,
	}));
	return openProject(text, list);
}

let saves = 0;

/** Saves when the interface says so: at the server, or as a file the browser downloads. */
export function offerSaves() {
	onFrame(({ state }) => {
		if (state.saves === saves) return;
		saves = state.saves;
		// The listener is called in the middle of a frame.
		setTimeout(shared ? saveShared : keeper ? keeper.save : save);
	});
}

/** The project as one file, with its videos, pictures and sounds in it when `what` is "all". */
export async function saveAsOne(what) {
	const withMedia = what === "all";
	if (!shared) return withMedia && keeper ? keeper.saveFile() : save();
	await seat?.settled().catch(() => {});
	download(`${projectsAddress()}/${encodeURIComponent(shared.id)}/file${withMedia ? "" : "?media=0"}`);
	send({ kind: "note", text: withMedia ? say("The project file is on its way to your downloads", "File proyek sedang diunduh") : say("The project file is on its way to your downloads. The media stay out.", "File proyek sedang diunduh, tanpa medianya") });
}

/** Asks the server to store the project now. It stores it by itself too. */
async function saveShared() {
	const address = `${shared.base}/${encodeURIComponent(shared.id)}/save`;
	let why = say("The server can't be reached.", "Server tidak bisa dihubungi.");
	try {
		const response = await fetch(address, { method: "POST", cache: "no-store" });
		const line = (await response.text()).split("\n", 1)[0];
		const head = JSON.parse(line);
		if (response.ok && head.ok !== false) {
			send({ kind: "note", text: say("Stored on the server", "Tersimpan di server") });
			return;
		}
		why = inWords(head.why) ?? why;
	} catch {
		// The reason above.
	}
	send({ kind: "note", text: `${say("Not saved.", "Belum tersimpan.")} ${why}` });
}

function save() {
	const text = projectText();
	if (!text) return;
	const name = `${fileNameOf(titleOf(JSON.parse(text).metadata?.name))}.json`;
	saveAs(new Blob([text], { type: "application/json" }), name);
	send({ kind: "note", text: say(`Saved ${name}`, `${name} tersimpan`) });
}
