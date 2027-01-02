// What the messages of the panels need from outside the project, for `Editor.learn` in editor/wants.blood: the
// files, the date, and the words somebody speaks.
import { HERE, libraryHere, listBack, putHere } from "./alone/removed.js";
import { onFrame, onMade, onStartedAgain, projectText, send, tell } from "./bridge.js";
import { comesAs, familiesIn, fonts, PLAIN } from "./fonts/fonts.js";
import { fontsToGet } from "./get-font.js";
import { media, SECOND } from "./media.js";
import { giveBack, givenBy, isShared, lookAgain, takeBack } from "./projects.js";
import { alsoKeeps, goneLine, offerBack, onBack } from "./removed.js";
import { carried, removedIn } from "./removed-lists.js";
import { say } from "./words.js";

/** The messages that want the words of every file. The server has them. */
const WORDS = new Set(["text.press", "moments.press", "moments.typed"]);
const KINDS = { video: "video", image: "image", sound: "audio", lut: "lut", model: "model", font: "font" };

const know = (field, value, by = tell) => by({ kind: "known", field, json: JSON.stringify(value) });

/** The files of the project as the packages take them: `media` in `wants.txt`. */
export const fileList = () => [
	...media.all().map(({ what, info, seconds, width, height, silent, credit, words, sounds }) => ({
		id: info.id,
		name: info.name,
		kind: KINDS[what],
		...((what === "video" || what === "sound") && { length: info.len / SECOND || seconds }),
		...(width > 0 && height > 0 && { width, height }),
		...(silent && { silent }),
		...(sounds > 1 && { audio: sounds }),
		...(words !== undefined && { words: words > 0 }),
		...(credit && { credit }),
	})),
	...media.gone.filter(({ id }) => !media.get(id)).map(({ id, name, kind, credit }) => ({ id, name, kind, missing: true, ...(credit && { credit }) })),
];

/** The families that are here besides those of the editor. Of the ones the texts name also an unusual one that this computer has. */
export const fontsHere = () => fonts.here(familiesIn(projectText()));

/** Tells which fonts a press can fetch. */
export const tellFontsToGet = (by = send) => know("font_get", fontsToGet(), by);

/** How large the picture of each file is. A 3D model has no size: it is seen in a picture as large as the frame. */
export const sizesOf = (files) => files.flatMap(({ id, kind, width, height }) => (kind === "model" ? [{ id, frame: true }] : width > 0 && height > 0 ? [{ id, width, height }] : []));

/** What a window that starts again has to hear again, by its field. */
const lasting = new Map();

/** Tells something that holds until it is told anew: what the recorder does ("recorder"), what was found ("finding"). */
export function tellLasting(field, value) {
	lasting.set(field, value);
	know(field, value, send);
}

/** What belongs to the person beside all projects, by its field: saved styles, own templates, the programs beside the editor. */
const keeping = new Map();
function keepFor(field, value, by = send) {
	keeping.set(field, value);
	know(field, value, by);
}
/** What the packs have, and the families that are here without them. */
let packs = null;
let taken = new Set();
/** Tells what the packs have. A font that is here already is not theirs: nothing of it is drawn, and it is not called after them. */
function tellPacks() {
	if (!packs) return;
	const fonts = Object.entries(packs.fonts ?? {}).filter(([family]) => !taken.has(family.toLowerCase()));
	keepFor("packs", { ...packs, fonts: Object.fromEntries(fonts) });
}
/** Without a server this browser keeps the saved styles and curves itself, by their package (alone/removed.js). */
const keepHere = (pack, library) => putHere(pack, carried(pack, libraryHere(pack), library));
/** How often it was asked, and the question whose answer counts now: an older answer that comes late has an older list. */
let asks = 0;
let counts = 0;
/** Tells what a package keeps for the person: as the server has it, or this browser. */
function tellLibrary(pack, given) {
	const library = given ?? (isShared() ? null : (keeping.get(`library.${pack}`) ?? libraryHere(pack)));
	if (library) keepFor(`library.${pack}`, library);
}
async function askKept() {
	const mine = ++asks;
	const { fields } = await givenBy("text.panel");
	if (mine < counts) return;
	counts = mine;
	tellLibrary("text", fields.library);
	// The styles of packs. When the last one is gone, that is said too.
	if (fields.packs || packs) packs = fields.packs ?? {};
	tellPacks();
	if (fields.templates) keepFor("templates", fields.templates);
	// The curves the person kept.
	const { fields: moving } = await givenBy("animation.kinds");
	if (mine === counts) tellLibrary("animation", moving.library);
	const { fields: more } = await givenBy("cutout.panel");
	if (more.tools && mine === counts) keepFor("tools", more.tools);
}
/** What is kept under this name, as a list. */
export const keptList = (field) => keeping.get(field) ?? [];
/** Asks for all of it anew. */
export const askAgain = () => askKept().catch((error) => console.info(`Nothing kept beside the projects: ${error.message}`));
onMade(({ ok, name, got }) => {
	if (!ok || (got?.library === undefined && got?.keep_template === undefined)) return;
	const there = giveBack(name, got);
	const pack = name.split(".")[0];
	if (got.library !== undefined && HERE.includes(pack)) {
		const before = keeping.get(`library.${pack}`) ?? (isShared() ? null : libraryHere(pack));
		if (!isShared()) keepHere(pack, got.library);
		offerList(pack, before, got.library, there);
	}
	// The answer comes in the middle of a frame.
	if (got.library !== undefined) setTimeout(() => keepFor(`library.${pack}`, got.library));
	// What the list says of a template is the server's to read.
	if (got.keep_template !== undefined) there.then(askAgain);
});

/** A style or a curve that was taken out of its list is offered back. */
function offerList(pack, before, library, there) {
	const gone = removedIn(carried(pack, before && { ...before, removed: [] }, library));
	if (!gone.length) return;
	const name = pack === "text" ? gone[0].name : say("Curve", "Kurva");
	there.then(() => offerBack(goneLine(name), gone.map(({ list, name }) => `list/${pack}/${list}/${name}`)));
}
alsoKeeps({ starts: "list/", isHere: () => !isShared(), back: listBack });
onBack(({ what, pack }) => {
	if (pack) keeping.delete(`library.${pack}`);
	if (pack || what === "template") askAgain();
});

/** Gives the fonts that are here to the page: the files of the project, then what lies there for every project. */
function takeFonts() {
	const own = media.all().filter(({ font }) => font).map(({ info, font, url }) => ({ id: info.id, ...font, url }));
	taken = new Set([...own.map(({ family }) => family), ...fonts.shipped, PLAIN].map((family) => String(family).toLowerCase()));
	// Of a family of the editor the weights that do not come with it, such as those of a project that was taken over.
	const more = new Set(fonts.shipped.map((family) => family.toLowerCase()).filter((family) => !own.some((one) => String(one.family).toLowerCase() === family)));
	fonts.own([...own, ...media.shelf.filter((font) => (more.has(font.family.toLowerCase()) ? !comesAs(font) : !taken.has(font.family.toLowerCase())))]);
}

/** For a film that is written of this text: its fonts are those of now, until the answer is called. */
export function keepFonts(text) {
	// The files may be here before a frame told of them.
	takeFonts();
	return fonts.keep(familiesIn(text));
}

/** Tells of the files whenever there are others. */
export function tellFiles() {
	let told = "";
	let opened = -1;
	onStartedAgain(() => {
		told = "";
		sizes = "{}";
		for (const [field, value] of lasting) know(field, value);
		for (const [field, value] of keeping) know(field, value);
	});
	// Also when an export is done that kept its fonts.
	fonts.onOthers(() => setTimeout(() => know("fonts", fontsHere(), send)));
	// A person who comes back may have put a pack there meanwhile, or changed one.
	window.addEventListener("focus", () => {
		if (opened < 0) return;
		askAgain();
		lookAgain();
	});
	onFrame(({ state }) => {
		if (state.opened !== opened) {
			opened = state.opened;
			// Another project: its window knows nothing yet.
			lasting.clear();
			// What holds by then: a style that was saved a moment ago may come in between, and an older list must not follow it.
			for (const field of keeping.keys()) setTimeout(() => know(field, keeping.get(field), send));
			askAgain();
		}
		const now = `${state.opened}/${media.changes}`;
		if (now === told) return;
		told = now;
		sizes = "{}";
		// The listener is called in the middle of a frame.
		setTimeout(() => {
			const files = fileList();
			know("files", sizesOf(files));
			takeFonts();
			know("fonts", fontsHere());
			tellFontsToGet(tell);
			tellPacks();
			know("media", files, send);
		});
	});
}

let sizes = "{}";
/**
 * Tells how large the selected texts are, and where, from `Screen.textSizes`. For the package `place` the middle of a picture is at
 * the place of its clip: a text that stands beside it is the filled part of a larger picture.
 */
export function tellSizes(texts) {
	const now = {};
	const areas = {};
	for (const [clip, [width, height, x, y]] of Object.entries(texts)) {
		const [wide, high] = [width + 2 * Math.abs(x), height + 2 * Math.abs(y)];
		now[clip] = [wide, high];
		if (x || y) areas[clip] = [x > 0 ? 1 - width / wide : 0, y > 0 ? 1 - height / high : 0, x < 0 ? width / wide : 1, y < 0 ? height / high : 1];
	}
	const text = JSON.stringify([now, areas]);
	if (text === sizes) return;
	sizes = text;
	know("sizes", now, send);
	know("areas", areas, send);
}

/** What a person did in the panel of a feature: `{ place, feature, does, key, text, held }`. */
export async function panelDid(what) {
	if (what.does === "press") know("now", new Date().toISOString());
	const message = `${what.feature}.${what.does}`;
	if (WORDS.has(message)) {
		// One of the person's own templates, or of a pack ("template:short-form:opener"), comes whole, for this press alone.
		const own = message === "text.press" && /^(forget-)?template:.+:/.test(what.key) ? { key: what.key } : {};
		const given = await givenBy(message, own).catch((error) => {
			// Without its files a template is not placed, and the person hears why. Any other press does without what is missing.
			if (own.key && error.message) send({ kind: "note", text: error.message });
			return null;
		});
		if (own.key && !given) return;
		for (const field of ["words", "heard", "loud", "chat"]) if (given?.fields[field]) know(field, given.fields[field]);
		if (given?.fields.library) keepFor(`library.${what.feature}`, given.fields.library);
		if (own.key) {
			const before = projectText();
			know("template_file", given.fields.template_file ?? null);
			send({ kind: "panel", ...what });
			know("template_file", null);
			// It was refused: the files that came for it go again.
			if (given.brought && projectText() === before) takeBack(given.brought);
			return;
		}
	}
	// Another window may have kept a curve since this one asked: the new list is made of the one that holds now.
	if (message === "animation.typed" && ["keepCurve", "dropCurve"].includes(what.key)) {
		const given = await givenBy("animation.kinds").catch(() => null);
		tellLibrary("animation", given?.fields.library);
	}
	send({ kind: "panel", ...what });
}
