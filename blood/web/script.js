// The card of the script: what is said, line by line, large enough to read while one records. The line that is read stands
// in the middle; the arrow keys go to the next one, and it can roll by itself. The server keeps the text (server/script-http.js)
// and tells when an agent wrote another one; nothing here asks again and again.
import { onFrame, send } from "./bridge.js";
import { isShared, onScript, openId, serverRoot } from "./projects.js";
import { countNow, recordAgain, recordingNow, recordLine, startOver } from "./recording.js";
import { repeatedCodes, scriptLines } from "./script-lines.js";
import { sign } from "./signs.js";
import { overTip } from "./voice-card.js";
import { say } from "./words.js";

const KEPT = "editor.script";
const SMALLEST = 16;
const LARGEST = 56;
const STEP = 4;
/** Points a second that it rolls by itself. */
const SLOWEST = 10;
const FASTEST = 200;

const how = { size: 28, speed: 40 };
try {
	Object.assign(how, JSON.parse(localStorage.getItem(KEPT)) ?? {});
} catch {
	// As it comes.
}
const keepHow = () => {
	try {
		localStorage.setItem(KEPT, JSON.stringify(how));
	} catch {
		// It holds as long as the page.
	}
};

/** The text of the open project, its mark at the server, and what a person types in place of it: `{ text, from, base }`. */
const script = { of: "", text: null, etag: null, isThere: false, failed: false };
const typed = new Map();
let lines = [];
let at = 0;
let rolls = 0;
let isOpen = false;

/** The codes of the lines a recording that begins now is about, for its name. Null when the card is shut or has none. */
export const lineInView = () => (isOpen && lines[at]?.code) || null;
export const isScriptOpen = () => isOpen;
/** The place of that line, and the way back to one, also while it rolls by itself. */
export const scriptLine = () => at;
export const showLine = (line) => goTo(line);
let goTo = () => {};
export const turnScript = () => send({ kind: "press", part: "bar", key: "script" });

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const tool = (key, drawn, does) => {
	const button = make("button", { type: "button", className: "signed" }, sign(drawn) ?? drawn);
	button.dataset.key = key;
	button.addEventListener("click", does);
	return button;
};
const named = (element, name) => {
	if (element.ariaLabel === name) return;
	element.ariaLabel = name;
	element.dataset.tip = name;
};
const leaves = (event) => event.preventDefault();

function keepTyped(edit) {
	if (edit) typed.set(script.of, edit);
	else typed.delete(script.of);
	if ([...typed.values()].some(({ text, from }) => text !== from)) addEventListener("beforeunload", leaves);
	else removeEventListener("beforeunload", leaves);
}

export function scriptCard(place, surface) {
	const title = make("h2");
	const position = make("span", { className: "quiet" });
	title.append(make("b"), position);
	const record = make("button", { type: "button", className: "record" }, make("i"), make("span"));
	// One spot for all of it: record, stop, keep and on to the next line.
	record.addEventListener("click", () => ["starting", "saving"].includes(recordingNow()) || (recordLine() && go(at + 1)));
	const retake = make("button", { type: "button", className: "edit" });
	retake.addEventListener("click", () => recordAgain());
	const over = make("button", { type: "button", className: "edit" });
	// The button that ends the take keeps the focus.
	over.addEventListener("pointerdown", (event) => event.preventDefault());
	over.addEventListener("click", startOver);
	const up = tool("up", "up", () => go(at - 1));
	const down = tool("down", "open", () => go(at + 1));
	const roll = tool("roll", "play", () => (rolls ? stopRolling() : startRolling()));
	const slower = tool("slower", "−", () => pace(-10));
	const faster = tool("faster", "+", () => pace(10));
	const smaller = tool("smaller", "A−", () => size(-STEP));
	const larger = tool("larger", "A+", () => size(STEP));
	const edit = make("button", { type: "button", className: "edit" });
	edit.addEventListener("click", () => type(script.text ?? ""));
	const again = tool("again", "turn-again", () => read());
	const close = tool("close", "close", turnScript);
	const tools = make("div", { className: "tools" }, record, over, retake, up, down, roll, slower, faster, smaller, larger);
	const head = make("header", {}, make("div", { className: "top" }, title, edit, again, close), tools);
	const list = make("ol");
	const hint = make("p", { className: "hint" });
	const field = make("textarea", { spellcheck: false });
	const told = make("p", { className: "told", role: "alert" });
	const cancel = make("button", { type: "button" });
	const theirs = make("button", { type: "button" });
	const done = make("button", { type: "submit", className: "go" });
	const form = make("form", {}, hint, field, told, make("div", { className: "buttons" }, theirs, cancel, done));
	const card = make("section", { className: "script", tabIndex: -1 }, head, list, form);
	place.append(card);

	const editing = () => typed.get(script.of) ?? null;
	/** Somebody else kept another text since this one was begun. */
	const isOther = () => !!editing() && editing().base !== null && script.etag !== editing().base;

	function draw() {
		const now = editing();
		const isEmpty = script.isThere && !script.failed && !lines.length;
		const types = !!now || isEmpty;
		title.firstChild.textContent = say("Script", "Naskah");
		position.textContent = types || !lines.length ? "" : `${lines[at]?.code ? `${lines[at].code} · ` : ""}${say(`${at + 1} of ${lines.length}`, `${at + 1} dari ${lines.length}`)}`;
		card.ariaLabel = say("Script", "Naskah");
		tools.hidden = types || !lines.length;
		edit.hidden = types || !lines.length;
		edit.textContent = say("Edit", "Ubah");
		form.hidden = !types;
		list.hidden = types;
		named(up, say("Line before", "Baris sebelumnya"));
		named(down, say("Next line", "Baris berikutnya"));
		named(roll, rolls ? say("Stop rolling", "Berhenti bergulir") : say("Roll by itself", "Gulir otomatis"));
		if (roll.dataset.now !== String(!!rolls)) {
			roll.dataset.now = String(!!rolls);
			roll.replaceChildren(sign(rolls ? "pause" : "play"));
		}
		slower.hidden = faster.hidden = !rolls;
		named(slower, say("Slower", "Lebih pelan"));
		named(faster, say("Faster", "Lebih cepat"));
		named(smaller, say("Smaller letters", "Perkecil huruf"));
		named(larger, say("Larger letters", "Perbesar huruf"));
		named(again, say("Load again", "Muat ulang"));
		named(close, say("Close", "Tutup"));
		const phase = recordingNow();
		const isOn = phase === "recording" || phase === "count";
		const isKept = phase === "review";
		record.classList.toggle("on", isOn);
		record.classList.toggle("keeps", isKept);
		record.ariaDisabled = ["starting", "saving"].includes(phase) ? "true" : null;
		record.disabled = phase === "recovery";
		record.lastChild.textContent = isKept ? say("Keep and next", "Simpan dan lanjut") : phase === "saving" ? say("Keeping it…", "Menyimpan…") : phase === "count" ? say(`Recording in ${countNow()}`, `Mulai dalam ${countNow()}`) : isOn ? say("Stop recording", "Berhenti merekam") : say("Record", "Rekam");
		over.hidden = phase !== "recording";
		over.textContent = say("Start over", "Ulang dari awal");
		over.dataset.tip = overTip();
		retake.hidden = !isKept;
		retake.textContent = say("Retake", "Rekam ulang");
		hint.hidden = !!now;
		hint.textContent = !isShared() ? say("A script needs a project on the server.", "Naskah cuma bisa untuk proyek di server.") : say("No script yet. Write it here, a line for each thing you say, as \"A01. Hello\", or let an AI write it.", "Belum ada naskah. Tulis di sini, satu baris untuk tiap kalimat, misalnya \"A01. Halo\", atau minta AI menulisnya.");
		field.disabled = !isShared();
		field.ariaLabel = say("Script", "Naskah");
		const text = now?.text ?? "";
		if (types && field.value !== text) field.value = text;
		const repeated = now ? repeatedCodes(scriptLines(now.text)) : repeatedCodes(lines);
		told.textContent = script.failed ? say("The script could not be loaded or kept.", "Naskah tidak bisa dimuat atau disimpan.") : repeated.length ? say(`${repeated.join(", ")} is used more than once. Give each line its own code.`, `${repeated.join(", ")} dipakai lebih dari sekali. Beri tiap baris kode sendiri.`) : isOther() ? say("The script was changed meanwhile.", "Naskahnya sudah diubah di tempat lain.") : "";
		told.hidden = !told.textContent;
		cancel.hidden = !now || !lines.length;
		cancel.textContent = say("Cancel", "Batal");
		theirs.hidden = !isOther();
		theirs.textContent = say("Open the new one", "Buka yang baru");
		done.textContent = isOther() ? say("Keep mine", "Simpan punyaku") : say("Save", "Simpan");
		done.disabled = !now?.text.trim() || repeated.length > 0;
		card.style.setProperty("--letters", `${how.size}px`);
	}

	/** The lines as buttons, with room above the first and below the last, so that each can stand in the middle. */
	function lay() {
		list.replaceChildren(
			make("li", { ariaHidden: "true", className: "apart" }),
			...lines.map(({ code, text }, i) => {
				const button = make("button", { type: "button" }, ...(code ? [make("small", { textContent: code })] : []), text);
				button.addEventListener("click", () => go(i));
				return make("li", {}, button);
			}),
			make("li", { ariaHidden: "true", className: "apart" }),
		);
		mark();
	}
	const itemOf = (i) => list.children[i + 1];
	function mark() {
		for (let i = 0; i < lines.length; i++) {
			const isNow = i === at;
			if ((itemOf(i).ariaCurrent === "true") !== isNow) itemOf(i).ariaCurrent = isNow ? "true" : null;
		}
	}
	/** The line that is read into the middle, or to the top when it is higher than the card. */
	function center() {
		const item = lines.length ? itemOf(at) : null;
		if (!item) return;
		const [box, line] = [list.getBoundingClientRect(), item.getBoundingClientRect()];
		list.scrollTop += line.top - box.top - Math.max(0, list.clientHeight - line.height) / 2;
	}
	function go(i) {
		stopRolling();
		at = Math.max(0, Math.min(lines.length - 1, i));
		mark();
		center();
		draw();
	}

	goTo = (line) => {
		at = Math.max(0, Math.min(lines.length - 1, line));
		mark();
		center();
		draw();
	};

	function startRolling() {
		let before = performance.now();
		// A browser keeps whole points only: what is less is carried along.
		let exact = list.scrollTop;
		const step = (now) => {
			// Somebody took it to another place: it rolls on from there.
			if (Math.abs(list.scrollTop - exact) > 2) exact = list.scrollTop;
			exact += (how.speed * (now - before)) / 1000;
			before = now;
			list.scrollTop = exact;
			const middle = list.getBoundingClientRect().top + list.clientHeight / 2;
			const i = lines.findIndex((_, k) => itemOf(k).getBoundingClientRect().bottom >= middle);
			if (i >= 0 && i !== at) {
				at = i;
				mark();
				draw();
			}
			if (list.scrollTop + list.clientHeight >= list.scrollHeight - 1) return stopRolling();
			rolls = requestAnimationFrame(step);
		};
		rolls = requestAnimationFrame(step);
		draw();
	}
	function stopRolling() {
		if (!rolls) return;
		cancelAnimationFrame(rolls);
		rolls = 0;
		draw();
	}
	function pace(by) {
		how.speed = Math.max(SLOWEST, Math.min(FASTEST, how.speed + by));
		keepHow();
	}
	function size(by) {
		how.size = Math.max(SMALLEST, Math.min(LARGEST, how.size + by));
		keepHow();
		draw();
		center();
	}

	function take(text) {
		if (text === script.text && script.isThere) return draw();
		script.text = text;
		script.isThere = true;
		const code = lines[at]?.code;
		lines = text ? scriptLines(text) : [];
		// The line that was read is found again by its code.
		const same = code ? lines.findIndex((one) => one.code === code) : -1;
		at = same >= 0 ? same : Math.max(0, Math.min(lines.length - 1, at));
		lay();
		draw();
		requestAnimationFrame(center);
	}

	async function read() {
		const id = openId();
		if (script.of !== id) {
			stopRolling();
			Object.assign(script, { of: id, text: null, etag: null, isThere: false, failed: false });
			lines = [];
			at = 0;
			lay();
		}
		const address = serverRoot("script");
		if (!address) return take(null);
		try {
			const response = await fetch(address, { cache: "no-store", headers: script.etag ? { "if-none-match": script.etag } : {} });
			if (script.of !== openId()) return;
			script.failed = false;
			if (response.status === 304) return draw();
			const answer = await response.json();
			if (!answer.ok) throw Error(answer.why);
			script.etag = response.headers.get("etag");
			take(answer.text);
		} catch (error) {
			console.info(`The script: ${error.message}`);
			script.failed = true;
			script.isThere = true;
			draw();
		}
	}

	function type(text) {
		stopRolling();
		keepTyped({ text, from: text, base: script.etag });
		draw();
		field.focus();
	}
	field.addEventListener("focus", () => editing() || type(""));
	field.addEventListener("input", () => {
		keepTyped({ ...editing(), text: field.value });
		draw();
	});
	cancel.addEventListener("click", () => {
		keepTyped(null);
		draw();
	});
	theirs.addEventListener("click", () => type(script.text ?? ""));
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		const { text, base } = editing();
		const address = serverRoot("script");
		try {
			const response = await fetch(address, { method: "PUT", headers: { "content-type": "application/json", ...(base && !isOther() && { "if-match": base }) }, body: JSON.stringify({ text }) });
			const answer = await response.json();
			script.etag = response.headers.get("etag") ?? script.etag;
			if (response.status === 412) return take(answer.text);
			if (!answer.ok) throw Error(answer.why);
			script.failed = false;
			keepTyped(null);
			take(text.trim() ? text : null);
		} catch (error) {
			console.info(`The script: ${error.message}`);
			script.failed = true;
			draw();
		}
	});

	card.addEventListener("keydown", (event) => {
		if (event.target === field) {
			event.stopPropagation();
			return;
		}
		const by = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[event.key];
		if (by && lines.length && !editing()) {
			event.preventDefault();
			event.stopPropagation();
			go(at + by);
		} else if (event.key === "Escape") surface.focus({ preventScroll: true });
	});
	new ResizeObserver(() => rolls || center()).observe(list);
	onScript(() => read());

	let opened = -1;
	let phase = "";
	onFrame(({ state }) => {
		const now = !place.hidden;
		if (!now) stopRolling();
		// It is read with the project, so that it is there when the card opens.
		if (state.opened !== opened) {
			opened = state.opened;
			setTimeout(read);
		} else if (now && !isOpen) requestAnimationFrame(center);
		isOpen = now;
		const doing = `${recordingNow()} ${countNow()}`;
		if (isOpen && phase !== doing) {
			phase = doing;
			draw();
		}
	});
	draw();
}
