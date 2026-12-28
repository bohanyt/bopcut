// How loud the film is, beside its time: the meter of `web/sound` on the mix before the volume of the preview.
// It has a place where the interface says so (a part of the kind "levels").
import { say } from "./words.js";

/** Its place in a bar. Empty where the files are played as they are. */
export const levels = Object.assign(document.createElement("span"), { className: "levels" });

/** Loaded with the preview: a page that plays the files as they are never needs it. */
let Meter = null;
let meter = null;
let lang = "";
/** The context that plays, and its node with everything in it. */
let heard = null;

function make() {
	lang = document.documentElement.lang;
	meter?.deaf();
	levels.replaceChildren();
	meter = new Meter(levels, { language: lang });
	meter.element.addEventListener("pointerenter", () => {
		const { short, whole, peak } = meter.shown;
		meter.element.dataset.tip = [[say("3 s", "3 dtk"), short], [say("Whole", "Semua"), whole], [say("Peak", "Puncak"), peak]].map((one) => one.join(" ")).join("   ");
	});
}

export async function showLevels() {
	({ Meter } = await import("./sound/meter.js"));
	make();
	if (heard) await hearLevels(...heard);
}

/** Listens to `mix`, a node of `context`. */
export function hearLevels(context, mix) {
	heard = [context, mix];
	return meter?.listen(context, mix);
}

export function levelsPlay(on) {
	if (!meter) return;
	if (on && lang !== document.documentElement.lang) {
		make();
		if (heard) hearLevels(...heard);
	}
	levels.classList.toggle("plays", on);
	if (on) meter.play();
	else meter.stop();
}
