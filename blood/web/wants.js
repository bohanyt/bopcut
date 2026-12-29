// What the messages of the panels need from outside the project, for `Editor.learn` in editor/wants.blood: the
// files, the date, and the words somebody speaks.
import { onFrame, onMade, onStartedAgain, send, tell } from "./bridge.js";
import { fonts, PLAIN } from "./fonts/fonts.js";
import { media, SECOND } from "./media.js";
import { giveBack, givenBy, lookAgain } from "./projects.js";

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
		...(words !== undefined && { words }),
		...(credit && { credit }),
	})),
	...media.gone.map(({ id, name, kind, credit }) => ({ id, name, kind, missing: true, ...(credit && { credit }) })),
];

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
async function askKept() {
	const { fields } = await givenBy("text.panel");
	if (fields.library) keepFor("library.text", fields.library);
	// The styles of packs. When the last one is gone, that is said too.
	if (fields.packs || keeping.has("packs")) keepFor("packs", fields.packs ?? {});
	if (fields.templates) keepFor("templates", fields.templates);
	const { fields: more } = await givenBy("cutout.panel");
	if (more.tools) keepFor("tools", more.tools);
}
const askAgain = () => askKept().catch((error) => console.info(`Nothing kept beside the projects: ${error.message}`));
onMade(({ ok, name, got }) => {
	if (!ok || (got?.library === undefined && got?.keep_template === undefined)) return;
	const there = giveBack(name, got);
	// The answer comes in the middle of a frame.
	if (got.library !== undefined) setTimeout(() => keepFor(`library.${name.split(".")[0]}`, got.library));
	// What the list says of a template is the server's to read.
	if (got.keep_template !== undefined) there.then(askAgain);
});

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
			for (const [field, value] of keeping) setTimeout(() => know(field, value, send));
			askAgain();
		}
		const now = `${state.opened}/${media.changes}`;
		if (now === told) return;
		told = now;
		sizes = "{}";
		// The listener is called in the middle of a frame.
		setTimeout(() => {
			const files = fileList();
			know("files", files.filter((file) => file.width).map(({ id, width, height }) => ({ id, width, height })));
			const own = media.all().filter(({ font }) => font).map(({ info, font, url }) => ({ id: info.id, ...font, url }));
			// A pack takes no place of a font that is here already.
			const taken = new Set([...own.map(({ family }) => family), ...fonts.shipped, PLAIN].map((family) => String(family).toLowerCase()));
			fonts.own([...own, ...media.shelf.filter(({ family }) => !taken.has(family.toLowerCase()))]);
			know("fonts", fonts.here());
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
		const given = await givenBy(message, own).catch(() => null);
		for (const field of ["words", "heard", "loud", "chat"]) if (given?.fields[field]) know(field, given.fields[field]);
		if (given?.fields.library) keepFor(`library.${what.feature}`, given.fields.library);
		if (own.key) {
			know("template_file", given?.fields.template_file ?? null);
			send({ kind: "panel", ...what });
			know("template_file", null);
			return;
		}
	}
	send({ kind: "panel", ...what });
}
