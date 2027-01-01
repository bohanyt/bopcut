// The pauses of a clip, on a card: how many go and how much time that saves is seen first, the shortest that counts can be
// changed, and one press cuts them (moments/pauses.blood). Where not all words are known the page listens for silence
// itself, file by file.
import { projectHost, send, wake } from "./bridge.js";
import { givenBy, post, sharedSeat } from "./projects.js";
import { say } from "./words.js";

/** Seconds: the shortest pause that counts, as the person left it. */
let shortest = 0.4;
const [LEAST, MOST, STEP] = [0.2, 2, 0.1];

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
/** Seconds with one place, as they are written in the language of the page. */
const seconds = (x) => say(`${x.toFixed(1)} s`, `${x.toFixed(1).replace(".", ",")} dtk`);
const pauses = (n) => say(n === 1 ? "1 pause" : `${n} pauses`, `${n} jeda`);

let dialog = null;

/** `got` is what `moments.press` answered. `listen(file, { signal, progress })` tells how loud a file is. */
export async function openPauses(got, goOn, listen) {
	if (dialog) return;
	const { v: _v, do: name, mode: _m, ...fields } = got.send;
	const stop = new AbortController();
	const title = make("h2", { id: "pauses-title", textContent: say("Tighten pauses", "Rapatkan jeda") });
	const slider = make("input", { type: "range", id: "pauses-shortest", min: LEAST, max: MOST, step: STEP, value: shortest, disabled: true });
	const chosen = make("output", { htmlFor: slider.id, textContent: seconds(shortest) });
	const line = make("p", { role: "status", textContent: say("Listening", "Mendengarkan") });
	const also = make("p", { className: "also" });
	const go = make("button", { type: "submit", className: "go", textContent: say("Tighten", "Rapatkan"), disabled: true });
	const close = make("button", { type: "button", textContent: say("Cancel", "Batal") });
	const form = make("form", { method: "dialog" }, title, make("label", { htmlFor: slider.id }, make("span", { textContent: say("Pauses longer than", "Jeda lebih dari") }), chosen), slider, line, also, make("div", { className: "buttons" }, close, go));
	const card = (dialog = make("dialog", { id: "pauses" }, form));
	card.setAttribute("aria-labelledby", title.id);

	let known = null;
	/** Says what would go, without doing it. */
	function count() {
		const { fields, after } = known;
		const answer = (sharedSeat() ?? projectHost()).message(name, { ...fields, shortest, try: true }, after);
		const { cuts = 0, removed = 0, gone = [] } = answer.got ?? {};
		go.disabled = !answer.ok || !cuts;
		line.textContent = !answer.ok ? answer.why : cuts ? say(`${pauses(cuts)}, ${seconds(removed)} shorter`, `${pauses(cuts)}, hemat ${seconds(removed)}`) : say("No pause is that long.", "Tidak ada jeda sepanjang itu.");
		also.textContent = answer.ok && cuts && gone.length ? say(`Goes with them: ${gone.length === 1 ? "1 clip" : `${gone.length} clips`} inside a pause`, `Ikut hilang: ${gone.length} klip di dalam jeda`) : "";
	}
	slider.addEventListener("input", () => {
		shortest = Number(slider.value);
		chosen.textContent = seconds(shortest);
		if (known) count();
	});
	close.addEventListener("click", () => card.close());
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		if (go.disabled) return;
		go.disabled = slider.disabled = true;
		try {
			if (!goOn()) return card.close();
			const { cuts, removed } = await post(name, { ...fields, shortest });
			card.close();
			send({ kind: "note", text: say(`${pauses(cuts)} cut, ${seconds(removed)} shorter`, `${pauses(cuts)} dipotong, ${seconds(removed)} lebih pendek`) });
		} catch (error) {
			line.textContent = error.message;
			go.disabled = slider.disabled = false;
		}
	});
	card.addEventListener("close", () => {
		stop.abort();
		card.remove();
		dialog = null;
		setTimeout(wake);
	});
	document.body.append(card);
	card.showModal();
	close.focus();

	try {
		const files = got.media ?? [];
		if (files.length) fields.loud = {};
		for (const [i, file] of files.entries()) {
			const progress = (share) => (line.textContent = `${say("Listening", "Mendengarkan")} ${Math.floor(((i + share) / files.length) * 100)}%`);
			fields.loud[file] = await listen(file, { signal: stop.signal, progress });
			if (stop.signal.aborted) return;
		}
		known = await givenBy(name, fields, () => !stop.signal.aborted);
		if (stop.signal.aborted) return;
		slider.disabled = false;
		count();
		slider.focus();
	} catch (error) {
		if (!stop.signal.aborted) line.textContent = error.message;
	}
}
