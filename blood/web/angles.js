// The cameras of a multicam clip, in a row under the preview: a small picture of what each saw at the playhead. A press on one,
// or its number, shows it from the playhead on; with Alt in the whole piece (editor/angles.blood). And making such a
// clip: the recordings are heard first, so that they can be lined up.
import { send } from "./bridge.js";
import { pictures } from "./draw/pictures.js";
import { typesIn } from "./keys.js";
import { media, SECOND } from "./media.js";
import { placesFor } from "./needs.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

export function anglesRow(surface) {
	const list = make("div", { className: "list" });
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const box = make("div", { id: "angles", className: "room", hidden: true }, list, close);
	box.role = "toolbar";
	/** `{ key, name, shown, seen }` of each camera, and what its button shows now. */
	let cameras = [];
	let drawn = [];

	const choose = (camera, whole) => send({ kind: "angle", key: camera.key, whole });
	list.addEventListener("click", (event) => {
		const at = [...list.children].indexOf(event.target.closest("button"));
		if (at < 0) return;
		choose(cameras[at], event.altKey);
		if (event.detail > 0) surface.focus({ preventScroll: true });
	});
	close.addEventListener("click", () => {
		send({ kind: "press", part: "angles", key: "close" });
		surface.focus({ preventScroll: true });
	});
	// They are no tools: one key has one tool, and here it has as many as there are cameras.
	window.addEventListener(
		"keydown",
		(event) => {
			if (box.hidden || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return;
			const camera = cameras[Number(/^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1]) - 1];
			if (!camera || typesIn(event.target) || document.querySelector("dialog:modal, #menu:not([hidden])")) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			choose(camera, event.altKey);
		},
		true,
	);

	return {
		box,
		show(next) {
			if (JSON.stringify(next) === JSON.stringify(cameras) && box.dataset.lang === document.documentElement.lang) return;
			cameras = next;
			box.dataset.lang = document.documentElement.lang;
			box.ariaLabel = say("Cameras", "Kamera");
			close.ariaLabel = close.dataset.tip = say("Close", "Tutup");
			while (list.childElementCount > cameras.length) list.lastChild.remove();
			while (list.childElementCount < cameras.length)
				list.append(make("button", { type: "button" }, make("canvas", { width: 128, height: 72 }), make("b", { textContent: list.childElementCount + 1 }), make("span", { className: "name" })));
			drawn = [];
			cameras.forEach(({ name, shown }, i) => {
				const button = list.children[i];
				button.lastChild.textContent = name;
				button.ariaLabel = `${i + 1}, ${name}`;
				button.ariaPressed = String(shown);
				button.dataset.tip = `${name}  ${i + 1}\n${say("With Alt: the whole piece", "Dengan Alt: seluruh potongan")}`;
			});
		},
		/** After every frame: what each camera saw at the playhead. */
		draw({ playhead }) {
			if (box.hidden) return;
			const now = playhead / SECOND;
			cameras.forEach(({ seen }, i) => {
				const part = seen.find(({ from, to }) => now >= from && now < to);
				const film = part && media.get(part.media)?.film;
				const second = part && part.at + (now - part.from) * part.rate;
				const id = film?.count ? film.first + Math.min(film.count - 1, Math.max(0, Math.floor((second / film.file.seconds) * film.count))) : 0;
				const picture = id ? pictures.get(id) : null;
				const button = list.children[i];
				button.classList.toggle("none", !part);
				if (drawn[i] === (picture ?? null)) return;
				drawn[i] = picture ?? null;
				const ink = button.firstChild.getContext("2d");
				ink.clearRect(0, 0, 128, 72);
				if (picture) ink.drawImage(picture, 0, 0, 128, 72);
			});
		},
	};
}

/** Makes one clip of these recordings. Where their sound says how they belong together, they are lined up by it. */
export async function makeMulticam(...clips) {
	send({ kind: "note", text: say("Listening", "Mendengarkan") });
	let places = "";
	try {
		const found = await placesFor(clips);
		if (clips.every((clip) => found[clip]?.sure)) places = JSON.stringify(found);
	} catch (error) {
		console.info(`Not lined up by sound: ${error.message}`);
	}
	send({ kind: "multicam", clips, places, now: new Date().toISOString() });
}
