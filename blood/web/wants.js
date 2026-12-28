// What the messages of the panels need from outside the project, for `Editor.learn` in editor/wants.blood: the
// files, the date, and the words somebody speaks.
import { onFrame, onStartedAgain, send, tell } from "./bridge.js";
import { media, SECOND } from "./media.js";
import { givenBy } from "./projects.js";

/** The features whose presses want the words of every file. The server has them. */
const WORDS = new Set(["text"]);
const KINDS = { video: "video", image: "image", sound: "audio" };

const know = (field, value, by = tell) => by({ kind: "known", field, json: JSON.stringify(value) });

/** The files of the project as the packages take them: `media` in `wants.txt`. */
export const fileList = () => [
	...media.all().map(({ what, info, seconds, width, height, silent }) => ({
		id: info.id,
		name: info.name,
		kind: KINDS[what],
		...(what !== "image" && { length: info.len / SECOND || seconds }),
		...(width > 0 && height > 0 && { width, height }),
		...(silent && { silent }),
	})),
	...media.gone.map(({ id, name, kind }) => ({ id, name, kind, missing: true })),
];

/** Tells of the files whenever there are others. */
export function tellFiles() {
	let told = "";
	onStartedAgain(() => {
		told = "";
		sizes = "{}";
	});
	onFrame(({ state }) => {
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
	if (what.does === "press") {
		know("now", new Date().toISOString());
		if (WORDS.has(what.feature)) {
			const given = await givenBy(`${what.feature}.press`).catch(() => null);
			if (given?.fields.words) know("words", given.fields.words);
		}
	}
	send({ kind: "panel", ...what });
}
