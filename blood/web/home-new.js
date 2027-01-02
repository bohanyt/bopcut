// What a new project is for, and its frame: asked on the first page before the editor opens.
import { ask } from "./home-asks.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** The frame that was last taken for each kind of project, in this browser. */
const KEPT = "editor.new-frames";
/** Short clips are mostly tall, videos with a script mostly wide. */
const USUAL = { editing: "tall", creating: "wide", "": "wide" };

function kept() {
	try {
		return { ...USUAL, ...JSON.parse(localStorage.getItem(KEPT)) };
	} catch {
		return USUAL;
	}
}

/** Opens the window. Each card says the frame it starts with, and leads to the new project. */
export function askNew(lang) {
	const shapes = [["tall", say("Vertical", "Tegak"), "9:16", 9 / 16], ["wide", say("Wide", "Lebar"), "16:9", 16 / 9], ["square", say("Square", "Kotak"), "1:1", 1]];
	const shapeOf = (wanted) => {
		const [, name, sides, ratio] = shapes.find(([key]) => key === wanted) ?? shapes[1];
		const drawn = make("i");
		drawn.style.aspectRatio = ratio;
		return [drawn, `${name} ${sides}`];
	};
	let chosen = "";
	/** Whether a frame was chosen for this kind of project before. */
	const wasChosen = (mode) => {
		try {
			return !!JSON.parse(localStorage.getItem(KEPT))?.[mode];
		} catch {
			return false;
		}
	};
	const usual = kept();
	const frames = make("fieldset", { className: "shapes" }, make("legend", { textContent: say("Frame", "Bingkai") }));
	for (const [key] of shapes) {
		const input = make("input", { type: "radio", name: "shape", value: key });
		input.addEventListener("change", () => {
			chosen = key;
			lead();
		});
		frames.append(make("label", {}, input, ...shapeOf(key)));
	}
	const cards = [
		["editing", "split", say("Editing", "Mengedit"), say("Clips from a long recording, or a talk that is tidied up.", "Klip dari rekaman panjang, atau obrolan yang dirapikan.")],
		["creating", "film", say("Creating", "Membuat"), say("Starts with a script: the pictures come to the words.", "Mulai dari naskah: gambarnya mengikuti kata-kata.")],
	].map(([mode, drawn, name, about]) => {
		const frame = make("span", { style: "display: flex; align-items: center; gap: 6px" });
		const card = make("a", {}, sign(drawn), make("b", { textContent: name }), make("span", { textContent: about }), frame);
		card.dataset.mode = mode;
		return [mode, card, frame];
	});
	const plain = make("a", { className: "plain", textContent: say("Start without a mode", "Mulai tanpa mode") });
	plain.dataset.mode = "";
	const lead = () => {
		for (const [mode, card, frame] of [...cards, ["", plain, null]]) {
			const shape = chosen || usual[mode];
			// A frame nobody saw on the way is none that was chosen: the first video gives it then.
			card.href = `web/?${new URLSearchParams({ lang, ...((mode || chosen || wasChosen(mode)) && { shape }), ...(mode && { mode }) })}`;
			if (!frame) continue;
			const [drawn, name] = shapeOf(shape);
			drawn.style.cssText += "height: 14px; border: 1px solid; border-radius: 2px";
			frame.replaceChildren(drawn, name);
		}
	};
	lead();
	const dialog = ask(
		say("What is this project for?", "Proyek ini buat apa?"),
		frames,
		make("div", { className: "modes" }, ...cards.map(([, card]) => card)),
		make("footer", {}, plain),
	);
	dialog.classList.add("large");
	dialog.addEventListener("click", (event) => {
		const mode = event.target.closest("a")?.dataset.mode;
		if (mode === undefined || !chosen) return;
		try {
			localStorage.setItem(KEPT, JSON.stringify({ ...kept(), [mode]: chosen }));
		} catch {
			// No storage: it asks again next time.
		}
	});
	cards[0][1].focus();
}
