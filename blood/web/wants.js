// What the messages of the panels need from outside the project, for `Editor.learn` in editor/wants.blood: the
// files, the date, and the words somebody speaks.
import { onFrame, onStartedAgain, send, tell } from "./bridge.js";
import { media, SECOND } from "./media.js";
import { givenBy } from "./projects.js";

/** The messages that want the words of every file. The server has them. */
const WORDS = new Set(["text.press", "moments.press", "moments.typed"]);
const KINDS = { video: "video", image: "image", sound: "audio", lut: "lut", model: "model" };

const know = (field, value, by = tell) => by({ kind: "known", field, json: JSON.stringify(value) });

/** The files of the project as the packages take them: `media` in `wants.txt`. */
export const fileList = () => [
	...media.all().map(({ what, info, seconds, width, height, silent, credit, words }) => ({
		id: info.id,
		name: info.name,
		kind: KINDS[what],
		...((what === "video" || what === "sound") && { length: info.len / SECOND || seconds }),
		...(width > 0 && height > 0 && { width, height }),
		...(silent && { silent }),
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

/** Tells of the files whenever there are others. */
export function tellFiles() {
	let told = "";
	let opened = -1;
	onStartedAgain(() => {
		told = "";
		sizes = "{}";
		for (const [field, value] of lasting) know(field, value);
	});
	onFrame(({ state }) => {
		if (state.opened !== opened) {
			opened = state.opened;
			// Another project: its window knows nothing yet.
			lasting.clear();
		}
		const now = `${state.opened}/${media.changes}`;
		if (now === told) return;
		told = now;
		sizes = "{}";
		// The listener is called in the middle of a frame.
		setTimeout(() => {
			const files = fileList();
			know("files", files.filter((file) => file.width).map(({ id, width, height }) => ({ id, width, height })));
			know("media", files, send);
		});
	});
}

/** Tells how large the selected texts are, as `Show.textSizes` answers it: for lining them up. */
let sizes = "{}";
export function tellSizes(now) {
	const text = JSON.stringify(now);
	if (text === sizes) return;
	sizes = text;
	know("sizes", now, send);
}

/** What a person did in the panel of a feature: `{ place, feature, does, key, text, held }`. */
export async function panelDid(what) {
	if (what.does === "press") know("now", new Date().toISOString());
	const message = `${what.feature}.${what.does}`;
	if (WORDS.has(message)) {
		const given = await givenBy(message).catch(() => null);
		for (const field of ["words", "heard"]) if (given?.fields[field]) know(field, given.fields[field]);
	}
	send({ kind: "panel", ...what });
}
