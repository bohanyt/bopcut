// The whole script with a new voice (blood/sound/script.blood), in the card of the script: read in one go, or brought in as
// a file. For a file it is told first what would change. Afterwards: how many lines are new and how long the film is now,
// what was left out or said otherwise, each place where two lines meet to be heard, and for each line its former take.
// The step is one, and one undo takes all of it back, also when some lines kept their former take meanwhile.
import { projectText, report, send, where } from "./bridge.js";
import { captionsCard, play } from "./captions.js";
import { media, SECOND } from "./media.js";
import { bring, openId, post, stepsTaken } from "./projects.js";
import { sign } from "./signs.js";
import { toldLine } from "./voice-card.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const note = (text) => send({ kind: "note", text });
/** Seconds that are heard on each side of a place where two lines meet. */
const BESIDE = 1;
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;
const long = (seconds) => {
	const text = seconds.toLocaleString(document.documentElement.lang, { maximumFractionDigits: 1 });
	return say(`${text} s`, `${text} dtk`);
};
/** The scenes of the project: how long it is stands before them, and is written a moment later. */
const filmText = () => projectText().replace(/^.*?"scenes":/s, "");
const codes = (all) => (all.length > 12 ? `${all.slice(0, 12).join(", ")} ${say(`and ${all.length - 12} more`, `dan ${all.length - 12} lagi`)}` : all.join(", "));

/** What the person is told of a change, a line each. `isDone`: it was made. */
function tells(got, { isDone, odd = [], told = "" }) {
	const by = got.after - got.before;
	const length = Math.abs(by) < 0.05 ? say(`The film stays ${clock(got.after)} long.`, `Panjang film tetap ${clock(got.after)}.`) : by > 0 ? say(`The film ${isDone ? "is" : "gets"} ${long(by)} longer: ${clock(got.after)}.`, `Filmnya ${long(by)} lebih panjang: ${clock(got.after)}.`) : say(`The film ${isDone ? "is" : "gets"} ${long(-by)} shorter: ${clock(got.after)}.`, `Filmnya ${long(-by)} lebih pendek: ${clock(got.after)}.`);
	const list = (key, english, indonesian) => got[key]?.length && say(`${english}: ${codes(got[key])}`, `${indonesian}: ${codes(got[key])}`);
	return [
		length,
		told && toldLine(told),
		list("missing", "Not read, so nothing changes there", "Tidak dibaca, jadi tidak berubah"),
		list("added", "New in the film", "Baru di film"),
		list("again", "Read more than once, and the last reading counts", "Dibaca lebih dari sekali, yang terakhir dipakai"),
		list("locked", "Locked, so the old voice stays", "Terkunci, jadi suara lama tetap"),
		list("beside", "These still play and may say the same, because their words are not known or they are a video", "Ini masih terdengar dan mungkin mengucapkan hal yang sama, karena kata-katanya belum diketahui atau berupa video"),
		list("speed", "Had another speed, and plays at the recorded one now", "Tadinya dipercepat atau diperlambat, sekarang kecepatan aslinya"),
		list("rough", "Were one take, so where one ends is only near", "Tadinya satu take, jadi batas barisnya kira-kira"),
		...(got.differs ?? []).map(({ line, said }) => say(`${line} was read as: ${said}`, `${line} terbaca: ${said}`)),
		...(got.besides ?? []).map(({ at, said }) => say(`In no line, left out (${clock(at)}): ${said}`, `Tidak ada di naskah, tidak dipakai (${clock(at)}): ${said}`)),
		got.spread && say("The captions are spread over the new lines. Make them anew to have each word in time.", "Teks otomatis dibagi rata ke baris baru. Buat ulang supaya tiap kata pas."),
		got.captions && say(`Captions without room are gone: ${got.captions}`, `Teks otomatis yang tidak muat dihapus: ${got.captions}`),
		got.stays && say("Something over the lines could not move with them and stays where it was.", "Ada yang tidak bisa ikut bergeser dengan barisnya, jadi tetap di tempatnya."),
		got.still && say(`The video is too short, so its last picture stands still: ${codes(got.still.map(({ line }) => line))}`, `Videonya kurang panjang, jadi gambar terakhirnya diam: ${codes(got.still.map(({ line }) => line))}`),
		got.gap && say("Something is too short for the lines now, so there is a gap.", "Ada yang kurang panjang untuk barisnya, jadi ada celah."),
		got.apart && say("A transition does not show, because its two clips no longer touch.", "Ada transisi yang tidak tampil karena kedua klipnya tidak lagi bersentuhan."),
		odd.length && say(`Listen to these, their length is unusual: ${codes(odd)}`, `Dengarkan yang ini, panjangnya tidak biasa: ${codes(odd)}`),
	].filter(Boolean);
}

/**
 * `script` is the card: `{ text(), lines(), changed() }`, its text with codes, its lines `[{ code, text }]`, and what
 * is called when this shows or hides. Answers `{ element, isOpen(), take(files), said(got, more), draw() }`.
 */
export function newVoice(script) {
	const title = make("h3");
	const about = make("div", { className: "tells", role: "status" });
	const list = make("ul");
	const hear = make("button", { type: "button" });
	const back = make("button", { type: "button" });
	const done = make("button", { type: "button", className: "lead" });
	const element = make("section", { className: "new-voice", hidden: true }, make("div", { className: "all" }, title, about, list), make("div", { className: "buttons" }, hear, back, done));

	/**
	 * What is shown: `{ of, scene, ask, got, odd, told, isDone, text }`. `ask` is the message, and `text` the project right after
	 * it was done: while that stands, a former take is part of the same step.
	 */
	let now = null;
	let isBusy = false;
	/** What the rows were made of. */
	let shown = "";
	/** The seam that is heard, and -1 for none. */
	let seam = -1;

	const isHere = () => now && now.of === openId() && now.scene === where().scene;
	const shut = () => {
		stopHearing();
		now = null;
		element.hidden = true;
		script.changed();
	};
	const show = (next) => {
		now = next;
		element.hidden = false;
		draw();
		element.firstChild.scrollTop = 0;
		script.changed();
		done.focus({ preventScroll: true });
	};
	const message = ({ do: name, ...fields }, more = {}) => post(name, { ...fields, script: script.text(), lang: document.documentElement.lang, person: true, ...more });

	/** One thing at a time, and what goes wrong is told. */
	async function during(work) {
		if (isBusy) return;
		isBusy = true;
		draw();
		try {
			await work();
		} catch (error) {
			note(error.message);
		} finally {
			isBusy = false;
			draw();
		}
	}

	const press = (key) => send({ kind: "press", part: document.body.classList.contains("phone") ? "player" : "bar", key });
	/** Takes the step back. False when something was changed since: then it is no longer the last one. */
	async function undo() {
		if (filmText() !== now.text) return false;
		press("undo");
		for (let i = 0; i < 100 && filmText() === now.text; i++) await new Promise((done) => setTimeout(done, 20));
		return filmText() !== now.text;
	}

	/** Does it, with these lines left at their former take. */
	async function put(keep) {
		const got = await message(now.ask, keep.length ? { keep } : {});
		// A line that keeps its former take is not among the answers, and has its row from before.
		Object.assign(now, { got, keep, isDone: true, clips: new Map([...(now.clips ?? []), ...clipsIn(got)]) });
		await stepsTaken();
		now.text = filmText();
	}

	/** Lets another take of a line play: the former one, or the new one. */
	const turn = (code) =>
		during(async () => {
			stopHearing();
			const { got, keep = [] } = now;
			const isKept = keep.includes(code);
			const next = isKept ? keep.filter((one) => one !== code) : [...keep, code];
			if (await undo()) {
				return put(next).catch((error) => {
					// The film has the new voice again, as it was before the press.
					press("redo");
					throw error;
				});
			}
			// Somebody worked on since: a step of its own.
			const clip = now.clips.get(code);
			const takes = takesOf(clip);
			const at = takes.findIndex(({ media: id }) => id === now.ask.media);
			if (at < 1) throw Error(say("This line was changed meanwhile.", "Baris ini sudah diubah."));
			await post("sound.choose_take", { scene: now.scene, clip, take: String(isKept ? at + 1 : at), person: true });
			now.keep = next;
			got.kept = next;
		});

	const clipsNow = () => JSON.parse(projectText()).scenes.find(({ id }) => id === now.scene)?.tracks.audio.flatMap(({ elements }) => elements) ?? [];
	const takesIn = (one) => one?.params?.["voice.takes"] ?? [];
	const takesOf = (clip) => takesIn(clipsNow().find(({ id }) => id === clip));
	/** Each line that has the new take, where it is now: `{ code, clip, from, to, isNew }` in seconds, in the order of the film. */
	function rows() {
		const there = new Map(clipsNow().map((one) => [one.id, one]));
		return [...now.clips].flatMap(([code, clip]) => {
			const one = there.get(clip);
			return one ? [{ code, clip, from: one.startTime / SECOND, to: (one.startTime + one.duration) / SECOND, canTurn: takesIn(one).length > 1 }] : [];
		}).sort((a, b) => a.from - b.from);
	}

	function stopHearing() {
		if (seam < 0) return;
		seam = -1;
		if (report().playing) send({ kind: "pause" });
		mark();
	}
	/** Plays from a second before each place where two lines meet to a second after it, one after the other. */
	function hearSeams(from = 0) {
		const all = rows();
		const next = all[from + 1];
		if (!next) {
			seam = -1;
			return mark();
		}
		seam = from;
		mark();
		const before = all[from];
		play(Math.max(0, before.to - BESIDE, before.from), Math.min(next.to, next.from + BESIDE), () => seam === from && hearSeams(from + 1));
	}
	function mark() {
		hear.textContent = seam < 0 ? say("Hear the joins", "Dengar sambungannya") : say("Stop", "Berhenti");
		const all = seam < 0 || !now ? [] : rows().slice(seam, seam + 2).map(({ code }) => code);
		for (const row of list.children) row.classList.toggle("heard", all.includes(row.dataset.code));
		if (seam >= 0) list.querySelector(".heard")?.scrollIntoView({ block: "nearest" });
	}

	function draw() {
		if (!now) return;
		const { got, isDone } = now;
		const count = got.lines;
		title.textContent = isDone ? say(`${count} ${count === 1 ? "line has" : "lines have"} the new voice`, `${count} baris memakai suara baru`) : say(`${count} ${count === 1 ? "line gets" : "lines get"} the new voice`, `${count} baris akan memakai suara baru`);
		about.replaceChildren(...tells(got, now).map((text) => make("p", { textContent: text })));
		hear.hidden = !isDone || count < 2;
		back.textContent = isDone ? say("Undo all", "Batalkan semua") : say("Cancel", "Batal");
		// Every line is locked, say.
		done.hidden = !isDone && !count;
		done.textContent = isDone ? say("Done", "Selesai") : say("Use this voice", "Pakai suara ini");
		for (const one of [hear, back, done]) one.disabled = isBusy;
		const texts = new Map(script.lines().map(({ code, text }) => [code, text]));
		// Rows that are as they were stay: a press that is under way would be lost with its button.
		const all = isDone ? rows() : (got.voices ?? []);
		const next = JSON.stringify([all, isDone, isBusy, now.keep, all.map(({ code, line }) => texts.get(code ?? line)), document.documentElement.lang]);
		if (next === shown) return mark();
		shown = next;
		if (!isDone) {
			list.replaceChildren(...all.map(({ line, at, end, was }) => make("li", {}, make("span", { className: "part" }, make("small", { textContent: line }), texts.get(line) ?? ""), make("span", { className: "side", textContent: was ? `${long(was)} → ${long(end - at)}` : long(end - at) }))));
			return mark();
		}
		const focused = document.activeElement?.dataset?.line;
		list.replaceChildren(
			...all.map(({ code, from, to, canTurn }) => {
				const part = make("button", { type: "button", className: "part", ariaLabel: `${say("Play", "Putar")} ${code}` }, sign("play"), make("small", { textContent: code }), make("span", { textContent: texts.get(code) ?? "" }));
				part.addEventListener("click", () => {
					stopHearing();
					play(from, to);
				});
				const row = make("li", {}, part);
				row.dataset.code = code;
				if (!canTurn) return row;
				const former = make("button", { type: "button", className: "former", ariaPressed: String((now.keep ?? []).includes(code)), textContent: say("Old take", "Take lama"), disabled: isBusy });
				former.ariaLabel = `${former.textContent} ${code}`;
				former.dataset.line = code;
				former.addEventListener("click", () => turn(code));
				row.append(former);
				return row;
			}),
		);
		if (focused) list.querySelector(`[data-line="${focused}"]`)?.focus({ preventScroll: true });
		mark();
	}

	hear.addEventListener("click", () => (seam < 0 ? hearSeams() : stopHearing()));
	done.addEventListener("click", () => {
		if (!now || now.isDone || !isHere()) return shut();
		void during(async () => {
			await put([]);
			done.focus({ preventScroll: true });
		});
	});
	back.addEventListener("click", () => {
		if (!now?.isDone || !isHere()) return shut();
		void during(async () => {
			stopHearing();
			if (!(await undo())) return note(say("The film was changed since. Use undo to go back step by step.", "Filmnya sudah diubah lagi. Pakai undo untuk mundur satu per satu."));
			shut();
		});
	});
	element.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || isBusy) return;
		event.stopPropagation();
		shut();
	});

	const clipsIn = (got) => new Map((got.voices ?? []).map(({ line, clip }) => [line, clip]));

	return {
		element,
		isOpen: () => !!now,
		/** The script was read, and is in the film: `got` is what `sound.script` answered. */
		async said(got, { ask, odd = [], told = "" }) {
			const of = openId();
			const { scene } = ask;
			await stepsTaken();
			if (of !== openId() || scene !== where().scene) return;
			show({ of, scene, ask, got, odd, told, isDone: true, text: filmText(), keep: [], clips: clipsIn(got) });
		},
		/** A recording of the whole script as a file: its words are heard where they are not known, and what would change is shown. */
		async take(file) {
			const of = openId();
			const { scene } = where();
			const given = await bring(file);
			const id = given?.info?.id;
			if (!id || of !== openId()) return;
			const length = (media.get(id)?.info.len ?? 0) / SECOND;
			if (!(length > 0)) return note(say("There is no sound in this file.", "Tidak ada suara di file ini."));
			/** What is still to be listened to. Null when its words are known. */
			const unheard = async () => {
				const got = await post("text.hear", { file: id, from: 0, to: length }).catch((error) => {
					// Its words are known already, and there is nothing to hear.
					console.info(`The words of ${file.name}: ${error.message}`);
					return null;
				});
				return got?.needs?.includes("heard") ? got : null;
			};
			const heard = await unheard();
			if (heard) {
				await (await captionsCard()).hear(heard, () => of === openId());
				if (of !== openId()) return;
				// The person stopped it, or a part could not be heard: the lines in it would be told as left out.
				if (await unheard()) return note(say("Its words are not known, so nobody can tell which line is where. Nothing was changed.", "Kata-katanya belum diketahui, jadi belum jelas baris mana ada di mana. Tidak ada yang diubah."));
			}
			if (of !== openId() || scene !== where().scene) return;
			const ask = { do: "sound.script", scene, media: id };
			show({ of, scene, ask, got: await message(ask, { check: true }), isDone: false });
		},
		/** Another project or scene is open, or the film was changed: what is shown goes along. */
		follow() {
			if (!now || isBusy) return;
			if (!isHere() || (now.isDone && !projectText().includes(`"${now.ask.media}"`))) shut();
			else if (now.isDone) draw();
		},
		draw,
	};
}
