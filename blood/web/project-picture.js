// The small picture of the open project, for the list of projects. The server keeps it (server/picture.js), or without
// one the browser (alone/keep.js). It is drawn when nobody
// has touched the page for a while, and only of a project that changed since its last one. Nothing asks for it again
// and again: a frame of the interface says that there may be something to do, and a page that rests draws none.
import { frozenFilm, onFrame, report } from "./bridge.js";
import { media } from "./media.js";
import { keptHere, openId, projectsAddress, sharedSeat } from "./projects.js";
import { isOpen } from "./quiet.js";
import { refusedFor } from "./refusals.js";
import { copiesRest } from "./small.js";

/** Its longer side, in points. */
const LONGER = 320;
/** The seconds of the film it may show. It shows the first that is not of one color, as a film often opens in black, and the very first when all of them are. */
const momentsOf = (seconds) => [Math.min(1, seconds / 2), ...[3, 8, 20].filter((at) => at < seconds / 2), seconds / 2, seconds * 0.8];
/** How far a color may be from the first one and still be the same, and how many points are looked at along each side. */
const SAME = 6;
const SIDE = 48;
/** Milliseconds without a hand on the page before it is drawn: the first one since the page opened, so that a short visit leaves one too, and any later one. */
const FIRST_REST = 3_000;
const REST = 10_000;
/** From one to the next. */
const APART = 120_000;
/** How often it waits for a preview that is still starting. */
const TRIES = 6;

const answerOf = async (address, how) => {
	const answer = await fetch(address, how).then((response) => response.json());
	if (!answer.ok) throw refusedFor(answer.why);
	return answer;
};
/** The server as who keeps the picture: `settled()`, `step()` of the project as it is now, `has()` the step of the picture it has or null, `keep(step, body)`. */
const server = {
	settled: () => sharedSeat().settled(),
	step: () => sharedSeat()?.host.seen,
	address: () => `${projectsAddress()}/${encodeURIComponent(openId())}/picture`,
	has: async () => (await answerOf(`${server.address()}?about=1`, { cache: "no-store" })).step,
	keep: (step, body) => answerOf(`${server.address()}?step=${step}`, { method: "PUT", body }),
};
/** Who keeps it, or null for a project that nobody keeps. */
const keeps = () => (sharedSeat() ? server : (keptHere()?.picture ?? null));

/** `view` is the preview: its `still` draws a film, and `draws` is missing where the browser can't. */
export function keepProjectPicture(view) {
	let touched = 0;
	let isHeld = false;
	let drawnAt = -APART;
	let timer = 0;
	let tries = 0;
	let isWorking = false;
	/** What the page showed when it was looked at last: the same is not looked at again. */
	let known = "";
	let last = "";

	const rest = () => (drawnAt < 0 ? FIRST_REST : REST);
	const now = () => {
		const { opened, revision } = report() ?? {};
		return `${opened} ${revision} ${media.gone.length} ${keeps() ? openId() : ""}`;
	};
	const isBusy = () => isHeld || !isOpen() || document.hidden || !keeps() || copiesRest() || !!report()?.playing;
	const soon = () => {
		if (timer || isWorking || (tries >= TRIES && !view.draws) || isBusy() || now() === known) return;
		timer = setTimeout(look, Math.max(touched + rest(), drawnAt + APART) - performance.now());
	};
	const touch = () => (touched = performance.now());
	/** After every frame. A change by somebody else and a film that plays keep the page from resting too. */
	const see = () => {
		if (now() !== last || report()?.playing) touch();
		last = now();
		soon();
	};

	async function look() {
		timer = 0;
		// Whatever is in the way ends with a frame, and that comes back here.
		if (isBusy()) return;
		if (performance.now() < touched + rest()) return soon();
		if (!view.draws) {
			tries++;
			touch();
			return soon();
		}
		isWorking = true;
		try {
			await media.coming;
			await keeps().settled();
			const seen = now();
			const has = await draw(view, isBusy);
			if (has === "drawn") drawnAt = performance.now();
			if (has !== "busy") known = seen;
		} catch (error) {
			known = now();
			console.info(`No picture of the project: ${error.message}`);
		} finally {
			isWorking = false;
			soon();
		}
	}

	const hand = (event) => {
		touch();
		const was = isHeld;
		// A button that was let go outside the window is seen with the next move.
		if (event.type.startsWith("pointer")) isHeld = event.buttons > 0;
		else if (event.type !== "dragover") isHeld = false;
		if (was && !isHeld) soon();
	};
	for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel", "dragover", "dragend", "drop"]) addEventListener(name, hand, { capture: true, passive: true });
	for (const name of ["keydown", "wheel"]) addEventListener(name, touch, { capture: true, passive: true });
	document.addEventListener("visibilitychange", soon);
	touch();
	onFrame(see);
}

/** Whether a picture has one color all over: it shows nothing. */
function isPlain(picture) {
	const small = new OffscreenCanvas(SIDE, SIDE).getContext("2d", { willReadFrequently: true });
	small.drawImage(picture, 0, 0, SIDE, SIDE);
	const { data } = small.getImageData(0, 0, SIDE, SIDE);
	return data.every((one, i) => Math.abs(one - data[i % 4]) <= SAME);
}

/** Draws the picture and has it kept, when there is none of the last step. Answers "drawn", "busy" when somebody came back, or "none". */
async function draw(view, isBusy) {
	const keeper = keeps();
	const has = await keeper.has();
	const step = keeper.step();
	// With files missing the one that is there says more.
	if (has === step || (has !== null && media.gone.length)) return "none";
	if (isBusy()) return "busy";
	const film = await frozenFilm(media.facts());
	let stills = null;
	try {
		const { width, height, seconds } = film;
		if (!(seconds > 0)) return "none";
		const share = Math.min(1, LONGER / Math.max(width, height));
		const [wide, high] = [width, height].map((side) => Math.max(1, Math.round(side * share)));
		const flat = new OffscreenCanvas(wide, high);
		const paper = flat.getContext("2d", { alpha: false });
		stills = view.stills({ film, width: wide, height: high });
		const show = async (at) => {
			const picture = await stills.at(at);
			paper.drawImage(picture, 0, 0);
			picture.close();
		};
		const moments = momentsOf(seconds);
		for (const at of moments) {
			await show(at);
			if (!isPlain(flat)) break;
			if (isBusy()) return "busy";
		}
		if (isPlain(flat)) await show(moments[0]);
		const body = await flat.convertToBlob({ type: "image/webp", quality: 0.8 });
		await keeper.keep(step, body);
		return "drawn";
	} finally {
		stills?.close();
		film.close();
	}
}
