// The card of the script: what is said, line by line, large enough to read while one records. The line that is read stands
// in the middle; the arrow keys go to the next one, and it can roll by itself. The server keeps the text (server/script-http.js)
// and tells when an agent wrote another one; nothing here asks again and again.
import { holdClose } from "./before-close.js";
import { startWords } from "./brief.js";
import { onFrame, projectHost, projectText, send, where } from "./bridge.js";
import { isShared, onScript, openId, serverRoot, sharedSeat } from "./projects.js";
import { canKeep, chooseLine, countNow, dropTake, endedAt, listen, recordAgain, recorderTells, recordingNow, recordLine, saveTake, startOver, tryAgain } from "./recording.js";
import { endOfLine, repeatedCodes, scriptLines, withCodes } from "./script-lines.js";
import { sign } from "./signs.js";
import { againTip, isLow, isTrouble, listenTip, overTip, retryName, toldLine } from "./voice-card.js";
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

/**
 * The text of the open project, and with a code on each line (`coded`), its mark at the server, whether an agent put it in
 * place of another one, and what a person types in place of it: `{ text, from, base }`.
 */
const script = { of: "", text: null, coded: null, etag: null, before: false, isThere: false, failed: false };
const typed = new Map();
let lines = [];
/** The takes that are on the timeline, by the places of the lines they say: `{ clip, ticks, end }` (`sound.lines`). */
let said = new Map();
let at = 0;
let rolls = 0;
let isOpen = false;

/** The codes of the lines a recording that begins now is about, for its name. Null when the card is shut or has none. */
export const lineInView = () => (isOpen && lines[at]?.code) || null;
export const isScriptOpen = () => isOpen;
/** The place of that line, and the way back to one, also while it rolls by itself. */
export const scriptLine = () => at;
export const showLine = (line) => goTo(line);
/** The line with this code, also when the text is not there yet. */
export function findLine(code) {
	sought = code;
	const line = lines.findIndex((one) => one.code === code);
	if (line >= 0) goTo(line);
}
let sought = "";
export const scriptText = () => script.coded ?? "";
/**
 * Where the line goes that is shown, in ticks: after all that are above it in the script, or before those below it. Null
 * when it has a take, or none of them has.
 */
export const placeOfLine = () => (lineInView() ? findPlace() : null);
/** A take goes by the code of its line: codes that the text only has here are kept with it. */
export const keepCodes = () => saveCodes();
/** The button for the next thing to do gets the focus, unless somebody types. */
export const focusRecord = () => takeFocus();
/** How loud the microphone is, under the buttons: who reads looks there. The recorder moves it. */
export const scriptMeter = document.createElement("i");
/** And is pressed. */
export const pressRecord = () => pressIt();
let goTo = () => {};
let takeFocus = () => {};
let pressIt = () => {};
let findPlace = () => null;
let saveCodes = () => {};
/** The codes in the names of the takes. */
const takenCodes = () => [...projectText().matchAll(/"name":"\S+ \d+ · ([A-Z]{1,4}\d+[A-Z]?)/g)].map(([, code]) => code);
/** On a phone it is a sheet, and the bar has no button for it while a clip is selected. */
export const turnScript = () => send(isOpen && document.body.classList.contains("phone") ? { kind: "press", part: "sheet", key: "close" } : { kind: "press", part: "bar", key: "script" });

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
const isUnsaved = () => [...typed.values()].some(({ text, from }) => text !== from);
holdClose("typed", isUnsaved);

function keepTyped(edit, of = script.of) {
	if (edit) typed.set(of, edit);
	else typed.delete(of);
	if (isUnsaved()) addEventListener("beforeunload", leaves);
	else removeEventListener("beforeunload", leaves);
}

export function scriptCard(place, surface) {
	const title = make("h2");
	const position = make("span", { className: "quiet" });
	title.append(make("b"), position);
	const record = make("button", { type: "button", className: "record" }, make("i"), make("span"));
	// One spot for all of it: record, stop, keep and on to the next line.
	record.addEventListener("click", async () => {
		if (["starting", "saving"].includes(recordingNow())) return;
		if (recordingNow() === "recovery") return tryAgain();
		// A take that was kept a moment ago counts too.
		if (recordingNow() === "idle") look();
		const one = said.get(at);
		const isPartOf = (i) => !!one && said.get(i)?.clip === one.clip;
		// One take of several lines is said again from its first one on.
		if (recordingNow() === "idle") {
			let first = at;
			while (isPartOf(first - 1)) first--;
			if (first !== at) go(first);
		}
		const [of, line] = [script.of, at];
		let next = at + 1;
		while (isPartOf(next)) next++;
		// Who went to another line while the take was compared is there already.
		if ((await recordLine(one)) && script.of === of && at === line && at === endedAt()) go(next);
	});
	// A key that is held presses a button again and again: the take would end as soon as it began.
	record.addEventListener("keydown", (event) => event.key === "Enter" && event.repeat && event.preventDefault());
	// On any button Space presses it. Here the film plays, as when nothing has the focus, and a new take is heard.
	for (const does of ["keydown", "keyup"]) {
		record.addEventListener(does, (event) => {
			const phase = recordingNow();
			if (event.key !== " " || !["idle", "review"].includes(phase)) return;
			event.preventDefault();
			if (does === "keyup" || event.repeat) return;
			if (phase === "review") listen();
			else send({ kind: "press", part: "player", key: "play" });
		});
	}
	pressIt = () => record.click();
	takeFocus = () => {
		const now = document.activeElement;
		const types = now?.checkVisibility?.() && now.matches("textarea, select, input:not([type=checkbox], [type=radio], [type=range])");
		if (!types) record.focus({ preventScroll: true });
	};
	const hearIt = make("button", { type: "button", className: "edit" });
	hearIt.addEventListener("click", () => listen(recordingNow() === "review" ? null : said.get(at)));
	const retake = make("button", { type: "button", className: "edit" });
	retake.addEventListener("click", () => recordAgain());
	// For a take that was not kept, where the recorder has no window of its own.
	const save = make("button", { type: "button", className: "edit" });
	save.addEventListener("click", saveTake);
	const drop = make("button", { type: "button", className: "edit" });
	drop.addEventListener("click", dropTake);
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
	edit.addEventListener("click", () => correct());
	const back = make("button", { type: "button", className: "edit" });
	back.addEventListener("click", async () => {
		const { of } = script;
		if (of !== openId()) return;
		back.disabled = true;
		let isDone = false;
		try {
			const answer = await (await fetch(serverRoot("script"), { method: "PUT", headers: { "content-type": "application/json", ...(script.etag && { "if-match": script.etag }) }, body: JSON.stringify({ back: true }) })).json();
			if (!answer.ok && answer.kind !== "changed") throw Error(answer.why);
			isDone = true;
		} catch (error) {
			console.info(`The script: ${error.message}`);
		}
		back.disabled = false;
		await read();
		if (isDone || of !== script.of) return;
		script.failed = true;
		draw();
	});
	const again = tool("again", "turn-again", async () => {
		await read();
		if (lines.length) takeFocus();
	});
	const close = tool("close", "close", () => {
		turnScript();
		surface.focus({ preventScroll: true });
	});
	const tools = make("div", { className: "tools" }, record, over, save, drop, hearIt, retake, up, down, roll, slower, faster, smaller, larger);
	// After the mouse the keys go on with the next step: Enter records, ends the take, and keeps it.
	tools.addEventListener("click", ({ detail }) => detail && takeFocus());
	/** What is wrong with the microphone or the take, where the recorder has no window of its own. */
	const trouble = make("p", { className: "told", role: "status", hidden: true });
	const heard = make("div", { className: "level", ariaHidden: "true" }, scriptMeter);
	const head = make("header", {}, make("div", { className: "top" }, title, back, edit, again, close), tools, trouble, heard);
	const list = make("ol");
	const hint = make("p", { className: "hint" });
	const copy = make("button", { type: "button", className: "ask" });
	copy.addEventListener("click", async () => {
		const { metadata } = JSON.parse(projectText());
		await navigator.clipboard.writeText(startWords(location.origin, { id: openId(), name: metadata?.name ?? "" })).then(
			() => send({ kind: "note", text: say("Copied. Paste it to your AI.", "Tersalin. Tempelkan ke AI-mu.") }),
			(error) => console.info(`Not copied: ${error.message}`),
		);
	});
	const field = make("textarea", { spellcheck: false });
	const told = make("p", { className: "told", role: "alert" });
	const cancel = make("button", { type: "button" });
	const theirs = make("button", { type: "button" });
	const done = make("button", { type: "submit", className: "go" });
	const form = make("form", {}, hint, copy, field, told, make("div", { className: "buttons" }, theirs, cancel, done));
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
		edit.dataset.tip = say("Begins at this line. So does a double click on a line, and F2.", "Mulai dari baris ini. Klik dua kali di barisnya atau F2 juga bisa.");
		back.hidden = types || !script.before;
		back.textContent = say("Other script", "Naskah lain");
		back.dataset.tip = say("An AI wrote this script in place of another one. This changes the two.", "Naskah ini ditulis AI, menggantikan naskah lain. Ini menukar keduanya.");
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
		const tells = recorderTells();
		const isStuck = phase === "recovery" && !!tells;
		record.classList.toggle("on", isOn);
		record.classList.toggle("keeps", isKept);
		record.ariaDisabled = ["starting", "saving"].includes(phase) ? "true" : null;
		record.disabled = phase === "recovery" && !isStuck;
		record.lastChild.textContent = isStuck ? say(...retryName(tells)) : isKept ? say("Keep and next", "Simpan dan lanjut") : phase === "saving" ? say("Keeping it…", "Menyimpan…") : phase === "count" ? say(`Recording in ${countNow()}`, `Mulai dalam ${countNow()}`) : isOn ? say("Stop recording", "Berhenti merekam") : said.has(at) && phase === "idle" ? say("Record again", "Rekam lagi") : say("Record", "Rekam");
		if (isKept) record.dataset.tip = say("Keeps this take and goes to the next line. Enter records it.", "Simpan take ini, lalu ke baris berikutnya. Enter untuk merekamnya.");
		else delete record.dataset.tip;
		drop.hidden = !isStuck;
		drop.textContent = say("Discard", "Buang");
		save.hidden = !isStuck || !canKeep();
		save.textContent = say("Save WAV", "Simpan WAV");
		over.hidden = heard.hidden = phase !== "recording";
		over.textContent = say("Start over", "Ulang dari awal");
		over.dataset.tip = overTip();
		retake.hidden = !isKept;
		retake.textContent = say("Retake", "Rekam ulang");
		retake.dataset.tip = againTip();
		hearIt.hidden = !isKept && !(phase === "idle" && said.has(at));
		hearIt.textContent = say("Listen", "Dengarkan");
		if (isKept) hearIt.dataset.tip = listenTip();
		else delete hearIt.dataset.tip;
		// There is room for what is done with a take.
		roll.hidden = smaller.hidden = larger.hidden = isKept || isStuck;
		trouble.textContent = isTrouble(tells) || isLow(phase, tells) || (tells && phase === "recovery") ? toldLine(tells) : "";
		trouble.hidden = !trouble.textContent;
		hint.hidden = !!now;
		hint.textContent = !isShared() ? say("A script needs a project on the server.", "Naskah cuma bisa untuk proyek di server.") : say("No script yet. Write it here, a line for each thing you say, as \"A01. Hello\", or let an AI write it.", "Belum ada naskah. Tulis di sini, satu baris untuk tiap kalimat, misalnya \"A01. Halo\", atau minta AI menulisnya.");
		copy.hidden = !!now || !isShared();
		copy.textContent = say("Copy prompt for AI", "Salin prompt untuk AI");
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
		done.dataset.tip = "Ctrl+Enter";
		done.disabled = !now?.text.trim() || repeated.length > 0;
		card.style.setProperty("--letters", `${how.size}px`);
	}

	/** The lines as buttons, with room above the first and below the last, so that each can stand in the middle. */
	function lay() {
		list.replaceChildren(
			make("li", { ariaHidden: "true", className: "apart" }),
			...lines.map(({ code, text }, i) => {
				const button = make("button", { type: "button" }, ...(code ? [make("small", { textContent: code })] : []), text);
				button.addEventListener("click", () => {
					go(i);
					takeFocus();
				});
				button.addEventListener("dblclick", () => canCorrect() && correct());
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
			itemOf(i).classList.toggle("said", said.has(i));
		}
	}
	/** Which lines are recorded already. */
	function look() {
		const next = new Map();
		if (lines.some(({ code }) => code)) {
			const answer = (sharedSeat() ?? projectHost()).message("sound.lines", { scene: where().scene });
			for (const { first, last, ...one } of (answer.ok && answer.got?.lines) || []) {
				const from = lines.findIndex(({ code }) => code === first);
				const to = lines.findIndex(({ code }) => code === last);
				// A line with a letter between them was added since, and nobody said it yet.
				lines.forEach(({ code }, i) => {
					if (i === from || i === to || (from >= 0 && i > from && i < to && /\d$/.test(code))) next.set(i, one);
				});
			}
		}
		if (JSON.stringify([...next]) === JSON.stringify([...said])) return;
		said = next;
		mark();
		draw();
	}
	findPlace = () => {
		look();
		if (said.has(at)) return null;
		// Lines can have changed their places in the script since they were recorded.
		const all = [...said];
		const above = all.filter(([i]) => i < at).map(([, { end }]) => end);
		if (above.length) return Math.max(...above);
		return all.length ? Math.min(...all.map(([, { ticks }]) => ticks)) : null;
	};
	saveCodes = async () => {
		const { of, text, coded, etag } = script;
		if (coded === text || of !== openId()) return;
		try {
			const response = await fetch(serverRoot("script"), { method: "PUT", headers: { "content-type": "application/json", ...(etag && { "if-match": etag }) }, body: JSON.stringify({ text: coded, codes: true }) });
			const answer = await response.json();
			if (of !== script.of) return;
			if (!answer.ok && response.status !== 412) throw Error(answer.why);
			script.etag = response.headers.get("etag") ?? script.etag;
			script.before = answer.before;
			// Who types already began from this text.
			if (answer.ok && typed.get(of)?.base === etag) typed.get(of).base = script.etag;
			take(answer.text);
		} catch (error) {
			// The next take tries it again.
			console.info(`The script: ${error.message}`);
		}
	};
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
		chooseLine(said.get(at));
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
		if (script.isThere && text && text === script.coded) script.text = text;
		if (text === script.text && script.isThere) return draw();
		script.text = text;
		script.coded = text && !scriptLines(text).some(({ code }) => code) ? withCodes(text, script.coded ?? "", takenCodes()) : text;
		script.isThere = true;
		const code = lines[at]?.code;
		const isFirst = !lines.length;
		lines = text ? scriptLines(script.coded) : [];
		// The line that was read is found again by its code.
		const same = code ? lines.findIndex((one) => one.code === code) : -1;
		at = same >= 0 ? same : Math.max(0, Math.min(lines.length - 1, at));
		said = new Map();
		lay();
		look();
		if (isFirst) goOn();
		draw();
		requestAnimationFrame(center);
		// A take keeps its line by them, also after a reload.
		void saveCodes();
	}

	/** The text was just opened: it stands at the line of a take that waits, or behind the last one that was said. */
	function goOn() {
		const waits = lines.findIndex(({ code }) => code && code === sought);
		sought = "";
		const next = Math.max(-1, ...said.keys()) + 1;
		at = waits >= 0 ? waits : next < lines.length ? next : 0;
		mark();
	}

	async function read() {
		const id = openId();
		if (script.of !== id) {
			stopRolling();
			Object.assign(script, { of: id, text: null, coded: null, etag: null, before: false, isThere: false, failed: false });
			lines = [];
			said = new Map();
			at = 0;
			lay();
		}
		const address = serverRoot("script");
		if (!address) return take(null);
		try {
			const response = await fetch(address, { cache: "no-store", headers: script.etag ? { "if-none-match": script.etag } : {} });
			const answer = response.status === 304 ? null : await response.json();
			// Another project was opened meanwhile.
			if (id !== openId()) return;
			script.failed = false;
			if (!answer) return draw();
			if (!answer.ok) throw Error(answer.why);
			script.etag = response.headers.get("etag");
			script.before = answer.before;
			take(answer.text);
		} catch (error) {
			console.info(`The script: ${error.message}`);
			if (id !== openId()) return;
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
	const canCorrect = () => !edit.hidden && recordingNow() === "idle";
	/** The text to type in, at the end of the line that is shown, which stands in the middle. */
	function correct() {
		const text = script.coded ?? "";
		const end = endOfLine(text, at);
		type(text);
		// How far down it is: as high as the text before it.
		field.value = text.slice(0, end);
		const down = field.scrollHeight;
		field.value = text;
		field.setSelectionRange(end, end);
		field.scrollTop = down - field.clientHeight / 2;
	}
	field.addEventListener("focus", () => editing() || type(""));
	field.addEventListener("input", () => {
		keepTyped({ ...editing(), text: field.value });
		draw();
	});
	cancel.addEventListener("click", () => {
		keepTyped(null);
		draw();
		takeFocus();
	});
	theirs.addEventListener("click", () => type(script.coded ?? ""));
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		const { text: written, base } = editing();
		const { of } = script;
		const text = withCodes(written, script.coded ?? "", takenCodes());
		// The card still shows the project from before.
		if (of !== openId()) return;
		const address = serverRoot("script");
		try {
			const response = await fetch(address, { method: "PUT", headers: { "content-type": "application/json", ...(base && !isOther() && { "if-match": base }) }, body: JSON.stringify({ text }) });
			const answer = await response.json();
			if (of !== script.of) return void (answer.ok && typed.get(of)?.text === written && keepTyped(null, of));
			script.etag = response.headers.get("etag") ?? script.etag;
			if (typeof answer.before === "boolean") script.before = answer.before;
			if (response.status === 412) return take(answer.text);
			if (!answer.ok) throw Error(answer.why);
			script.failed = false;
			keepTyped(null);
			take(text.trim() ? text : null);
			if (lines.length) takeFocus();
		} catch (error) {
			console.info(`The script: ${error.message}`);
			if (of !== script.of) return;
			script.failed = true;
			draw();
		}
	});

	card.addEventListener("keydown", (event) => {
		if (event.target === field) {
			event.stopPropagation();
			const now = editing();
			if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
				event.preventDefault();
				if (!done.disabled) form.requestSubmit();
			} else if (event.key === "Escape" && !cancel.hidden && now?.text === now?.from) {
				event.preventDefault();
				cancel.click();
			}
			return;
		}
		if (event.key === "F2" && canCorrect() && lines.length) {
			event.preventDefault();
			event.stopPropagation();
			return correct();
		}
		const by = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[event.key];
		if (by && lines.length && !editing()) {
			event.preventDefault();
			event.stopPropagation();
			go(at + by);
		} else if (event.key === "Escape" && recordingNow() === "idle") surface.focus({ preventScroll: true });
	});
	new ResizeObserver(() => rolls || center()).observe(list);
	onScript(() => read());

	let opened = -1;
	let phase = "";
	/** The project as `said` has it, and the wait for it to be still: a drag changes it with every move. */
	let seen = "";
	let due = 0;
	onFrame(({ state }) => {
		const now = !place.hidden;
		if (!now) stopRolling();
		// It is read with the project, so that it is there when the card opens.
		if (state.opened !== opened) {
			opened = state.opened;
			setTimeout(read);
		} else if (now && !isOpen) requestAnimationFrame(center);
		isOpen = now;
		const is = `${state.opened} ${state.revision} ${state.path}`;
		if (isOpen && seen !== is && !due) {
			due = setTimeout(() => {
				due = 0;
				look();
			}, 150);
			seen = is;
		}
		const doing = `${recordingNow()} ${countNow()} ${recorderTells()}`;
		if (isOpen && phase !== doing) {
			phase = doing;
			draw();
		}
	});
	draw();
}
