// The card for captions from speech: which model, how far it is, the words as they come, and afterwards
// the words to put right. It is filled into an element of the page and gets all it does from outside:
// README.md, "The card".
import { Unheard } from "./speech.js";

/** The model somebody chose stays chosen on this computer. */
const CHOSEN = "speech.model";
/** So many of the last words are on the card while it listens. */
const LAST = 60;
/** This much is played around a word, in seconds: alone nobody understands it. */
const AROUND = 0.35;

const make = (tag, given = {}, ...inside) => {
	const { data, ...rest } = given;
	const made = Object.assign(document.createElement(tag), rest);
	Object.assign(made.dataset, data);
	made.append(...inside);
	return made;
};

/** 75 is "1:15", an hour and more "1:02:05". */
export function clock(seconds) {
	const all = Math.max(0, Math.round(seconds));
	const two = (n) => String(n).padStart(2, "0");
	const [h, m, s] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60];
	return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** What makes two words the same: letters and digits only. */
const keyOf = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/**
 * - `room`: `{ element, open(), small(), close(), progress(share) }`, the place of the card. `share` is from 0 to 1,
 *   or null when nothing runs.
 * - `speech`: a `Speech` (speech.js). `memory`: a storage as `localStorage`.
 * - `ask(name, fields)`: a message that only reads. `post(name, fields)`: a step of the person. Both answer its values.
 * - `keys(done)`: a form for the key of a service (key.js), or nothing where no server could keep one.
 * - `say(english, indonesian)`, `note(text)`: a line of the page.
 * - `play(from, to)`: that part of the timeline, in seconds.
 *
 * `hear(got, goOn)` carries out an answer with `"needs":["heard"]`, `review(got)` one with `"needs":["review"]`.
 */
export function speechCard({ room, speech, memory = null, ask, post, say, note, play, keys = null }) {
	const title = make("h2", { id: "speech-title" });
	const small = make("button", { type: "button", className: "signed small", textContent: "–" });
	const close = make("button", { type: "button", className: "signed close", textContent: "×" });
	const body = make("div", { className: "inside" });
	const foot = make("footer");
	const card = make("section", { className: "speech" }, make("header", {}, title, small, close), body, foot);
	card.setAttribute("aria-labelledby", title.id);
	/** What closing the card stops. */
	let ends = () => {};
	/** Answers the question that is on the card with no, when something else comes in its place. */
	let gives = () => {};

	// A key that is pressed here is not one for the timeline.
	card.addEventListener("keydown", (event) => event.stopPropagation());
	small.addEventListener("click", () => room.small());
	close.addEventListener("click", () => shut());

	function open(heading, onEnd = () => {}) {
		gives();
		gives = () => {};
		ends = onEnd;
		title.textContent = heading;
		small.ariaLabel = say("Make it small", "Kecilkan");
		close.ariaLabel = say("Close", "Tutup");
		body.replaceChildren();
		foot.replaceChildren();
		if (card.parentNode !== room.element) room.element.replaceChildren(card);
		room.open();
	}

	function shut() {
		const end = ends;
		ends = () => {};
		end();
		room.progress(null);
		card.remove();
		room.close();
	}

	const button = (text, press, main = false) => {
		const made = make("button", { type: "button", className: main ? "go" : "", textContent: text });
		made.addEventListener("click", press);
		return made;
	};
	const recall = () => {
		try {
			return memory?.getItem(CHOSEN) ?? "";
		} catch {
			return "";
		}
	};

	/** The person wants this computer to listen although there is a service, as long as the page is open. */
	let isOwn = false;

	/** What to listen with, or null when the card was closed: a service the person has a key for, else a model. Asked for as long as none is here. */
	async function chosen() {
		if (!isOwn && (await speech.service?.())) return "service";
		const models = await speech.known();
		const before = models.find(({ id, ready }) => ready && id === recall());
		if (before) return before.id;
		const names = {
			small: [say("Better", "Lebih bagus"), ""],
			base: [say("Smaller download", "Download lebih kecil"), say("Much weaker in Indonesian", "Jauh lebih lemah untuk bahasa Indonesia")],
		};
		const can = models.filter(({ ready, offered }) => ready || offered);
		if (!can.length) throw Error(say("There is no speech model to fetch yet.", "Model ucapan belum bisa di-download."));
		return new Promise((done) => {
			open(say("Captions from speech", "Caption dari ucapan"), () => done(null));
			gives = () => done(null);
			const group = make("div", { className: "models" });
			group.setAttribute("role", "radiogroup");
			group.setAttribute("aria-label", say("Speech model", "Model ucapan"));
			for (const { id, bytes, ready } of can) {
				const [name, but] = names[id] ?? [id, ""];
				const pick = make("input", { type: "radio", name: "speech-model", value: id, checked: id === can[0].id });
				const size = ready ? say("here already", "sudah ada") : megabytes(bytes);
				group.append(make("label", {}, pick, make("span", {}, `${name}, ${size}`), ...(but ? [make("span", { className: "quiet", textContent: but })] : [])));
			}
			body.append(make("p", { textContent: say("The speech model is fetched once. After that everything runs on this computer.", "Model ucapan di-download sekali. Setelah itu semuanya jalan di komputer ini.") }), group);
			const picked = () => group.querySelector("input:checked").value;
			if (keys)
				body.append(
					keys(() => {
						ends = () => {};
						done("service");
					}),
				);
			// Nothing is fetched before this press, and it says how much comes and from where.
			const go = button("", () => {
				const id = picked();
				try {
					memory?.setItem(CHOSEN, id);
				} catch {
					// It is asked again the next time.
				}
				ends = () => {};
				done(id);
			}, true);
			const name = () => {
				const { bytes, ready, site } = can.find(({ id }) => id === picked());
				go.textContent = ready ? say("Listen now", "Dengarkan sekarang") : say(`Fetch ${megabytes(bytes)} from ${site}`, `Download ${megabytes(bytes)} dari ${site}`);
			};
			group.addEventListener("change", name);
			name();
			foot.append(go);
		});
	}

	/** Listens. Answers the files it could not hear, or null when somebody stopped it. */
	async function listen({ hear, language, names }, model) {
		const run = {};
		open(say("Listening", "Mendengarkan"), () => run.stop?.());
		const line = make("p", { className: "line", textContent: say("Getting ready", "Menyiapkan") });
		line.setAttribute("role", "status");
		const time = make("p", { className: "quiet" });
		const bar = make("progress", { max: 1, value: 0, ariaLabel: say("Listening", "Mendengarkan") });
		const words = make("p", { className: "words" });
		body.append(line, bar, time, words);
		foot.append(button(say("Stop", "Stop"), () => run.stop?.()));
		const about = speech.about(hear, model);
		const minutes = (seconds) =>
			seconds < 50 ? say("Less than a minute left", "Kurang dari semenit lagi") : say(`About ${Math.round(seconds / 60) || 1} min left`, `Sekitar ${Math.round(seconds / 60) || 1} menit lagi`);
		const share = (part) => {
			bar.value = part;
			room.progress(part);
		};
		const told = (state) => {
			if (state.stage === "model") {
				share(state.part ?? 0);
				line.textContent = say(`Fetching the speech model: ${Math.floor((state.part ?? 0) * 100)}%`, `Download model ucapan: ${Math.floor((state.part ?? 0) * 100)}%`);
				time.textContent = state.left > 0 ? minutes(state.left) : "";
			} else if (state.stage === "start") {
				share(0);
				line.textContent = say("Starting", "Memulai");
				time.textContent = about ? minutes(about) : say("How long it takes shows after the first words.", "Perkiraan waktunya muncul setelah kata pertama.");
			} else if (state.stage === "listen") {
				share(state.of ? state.done / state.of : 1);
				line.textContent = `${state.name}, ${clock(state.done)} / ${clock(state.of)}`;
				if (state.left !== undefined) time.textContent = minutes(state.left);
			} else if (state.stage === "words") {
				for (const [text] of state.words) words.append(make("span", { textContent: `${text} ` }));
				while (words.childElementCount > LAST) words.firstElementChild.remove();
				words.scrollTop = words.scrollHeight;
			}
		};
		if (model === "service") speech.service().then((by) => by && line.isConnected && line.after(make("p", { className: "quiet", textContent: say(`${by.name} listens: the sound goes there.`, `${by.name} yang mendengarkan: suaranya dikirim ke sana.`) })));
		const { done, stop } = speech.listen({ hear, language, names, model, told });
		run.stop = stop;
		try {
			const { failed } = await done;
			// Nothing was heard at all: the reason stays on the card, and nothing is asked for.
			if (failed.length && failed.length >= new Set(hear.map(({ media }) => media)).size) throw Error(`${failed[0].name}: ${failed[0].why}`);
			for (const { name, why } of failed) note(`${name}: ${why}`);
			return failed.map(({ media }) => media);
		} catch (error) {
			if (error.code === "stopped") return null;
			throw error;
		} finally {
			run.stop = null;
			ends = () => {};
			room.progress(null);
		}
	}

	/** Shows why it ended, and waits: true for another try. */
	const asksAgain = (error) =>
		new Promise((done) => {
			open(say("Captions from speech", "Caption dari ucapan"), () => done(false));
			gives = () => done(false);
			const why = make("p", { textContent: say(error.message, error.indonesian ?? error.message) });
			why.setAttribute("role", "alert");
			body.append(why);
			// The service is busy, or has no credit left: the captions need not wait for it.
			if (error.code === "service")
				foot.append(
					button(say("Listen on this computer", "Dengarkan di komputer ini"), () => {
						isOwn = true;
						done(true);
					}),
				);
			foot.append(button(say("Try again", "Coba lagi"), () => done(true), true));
		});

	async function hear(got, goOn = () => true) {
		for (;;) {
			try {
				const model = await chosen();
				if (!model) return;
				const without = await listen(got, model);
				if (!without) {
					shut();
					return note(say("Stopped. What was heard is kept.", "Dihentikan. Yang sudah didengar tetap disimpan."));
				}
				// Another project is open by now.
				if (!goOn()) return shut();
				// Only the words were asked for: they are kept with the file.
				if (!got.send) {
					shut();
					return note(say("The words are written down.", "Kata-katanya sudah dicatat."));
				}
				const { v: _v, do: name, mode: _mode, ...fields } = got.send;
				await post(name, { ...fields, ...(without.length && { without }) });
				return await review({ send: { do: "text.review", ...(fields.scene && { scene: fields.scene }), all: true } });
			} catch (error) {
				// The rest of what was asked for would fail in the same way: the person decides.
				if (!(await asksAgain(error instanceof Unheard || error instanceof Error ? error : Error(String(error))))) return;
			}
		}
	}

	/** The words of the captions: a press on one plays it and lets the person write it, Tab goes to the next one in question. */
	async function review({ send }) {
		const { do: name, v: _v, mode: _mode, ...fields } = send;
		const load = async (more = {}) => (await ask(name, { ...fields, ...more })).captions ?? [];
		const captions = await load();
		open(say("Check the words", "Cek kata-katanya"));
		if (!captions.length) {
			body.append(make("p", { textContent: say("There are no captions yet.", "Belum ada caption.") }));
			return;
		}
		/** Words somebody looked at and left as they are. */
		const seen = new Set();
		/** The changes go one after the other: those that were not answered yet. */
		const going = [];
		let last = Promise.resolve();
		/** The word that is being written, and the captions that could not be shown anew because of one. */
		let writing = null;
		const late = new Set();
		const placeOf = (clip, from) => `${clip} ${Math.round(from * 100)}`;
		const line = make("p", { className: "line" });
		line.setAttribute("role", "status");
		const more = make("div", { className: "more" });
		/** Why a word could not be changed. It stays until that word is written again. */
		const trouble = make("p", { hidden: true });
		trouble.setAttribute("role", "alert");
		const list = make("div", { className: "captions" });
		body.append(line, trouble, more, list);
		const next = button(say("Next unsure word", "Kata ragu berikutnya"), () => step(null, 1), true);
		foot.append(next);

		const inQuestion = () => [...list.querySelectorAll(".unsure")];
		const count = () => {
			const left = inQuestion().length;
			line.textContent = left ? say(`${left} ${left === 1 ? "word" : "words"} may be wrong. Tab goes to the next one.`, `${left} kata mungkin salah. Tab ke kata berikutnya.`) : say("No unsure words left.", "Tidak ada kata yang diragukan.");
			next.hidden = left === 0;
		};

		/** Whether a word is in question: marked, read out as such, and reached with Tab. */
		const question = (word, asked) => {
			word.classList.toggle("unsure", asked);
			word.tabIndex = asked ? 0 : -1;
			if (asked) word.setAttribute("aria-label", say(`${word.textContent}, may be wrong`, `${word.textContent}, mungkin salah`));
			else word.removeAttribute("aria-label");
			return word;
		};
		const wordOf = (clip, [number, text, from, to, unsure]) =>
			question(make("button", { type: "button", className: "word", textContent: text, data: { clip, number, from, to } }), unsure === 1 && !seen.has(placeOf(clip, from)));
		const fill = (row, { clip, words }) => {
			row.replaceChildren(make("span", { className: "time", textContent: clock(words[0]?.[2] ?? 0) }), ...words.flatMap((word) => [wordOf(clip, word), " "]));
			row.hidden = !words.length;
			return row;
		};
		for (const caption of captions) list.append(fill(make("p", { data: { clip: caption.clip } }), caption));
		count();

		/** Goes to the word in question after `from`, or before it. */
		function step(from, way) {
			const all = inQuestion();
			if (!all.length) return;
			const after = from ? all.filter((one) => one !== from && !!(from.compareDocumentPosition(one) & (way > 0 ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING))) : all;
			write((way > 0 ? after[0] : after.at(-1)) ?? all.at(way > 0 ? 0 : -1));
		}

		/** Lets the person write the word that is this button. */
		function write(word) {
			const { clip, from, to } = word.dataset;
			const was = word.textContent;
			const place = placeOf(clip, Number(from));
			if (trouble.dataset.place === place) trouble.hidden = true;
			writing = word;
			const field = make("input", { type: "text", className: "word", value: was, spellcheck: false, ariaLabel: say(`Instead of ${was}`, `Ganti ${was}`) });
			field.size = Math.max(3, was.length + 1);
			let over = false;
			const end = async (keeps, way = 0) => {
				if (over) return;
				over = true;
				const text = field.value.trim().replace(/\s+/g, " ");
				// A change of this word that was refused meanwhile has put back what it was.
				const was = word.textContent;
				const asked = word.classList.contains("unsure");
				seen.add(place);
				question(word, false);
				if (writing === word) writing = null;
				field.replaceWith(word);
				const changed = keeps && text !== was;
				const number = Number(word.dataset.number);
				// The words after it have other numbers when it is two words now, or none.
				const others = (text ? text.split(" ").length : 0) - 1;
				if (changed) {
					word.textContent = text;
					renumber(clip, number, others);
				}
				count();
				if (way) step(word, way);
				if (!changed) return late.has(clip) ? show(clip) : undefined;
				const back = () => {
					seen.delete(place);
					word.textContent = was;
					question(word, asked);
					// All after it, also what was written since, counted with its new words.
					renumber(clip, number + others, -others, word);
					for (const one of going) if (one.clip === clip && one.number > number + others) one.number -= others;
				};
				going.push({ clip, number, was, text, place, back });
				await (last = last.then(() => change(going[0])));
			};
			field.addEventListener("keydown", (event) => {
				if (event.key === "Tab" || event.key === "Enter") {
					event.preventDefault();
					end(true, event.shiftKey ? -1 : 1);
				} else if (event.key === "Escape") {
					event.preventDefault();
					end(false);
				}
			});
			field.addEventListener("input", () => {
				field.size = Math.max(3, field.value.length + 1);
			});
			field.addEventListener("blur", () => end(true));
			word.replaceWith(field);
			field.focus();
			field.select();
			field.scrollIntoView({ block: "nearest" });
			play(Math.max(0, Number(from) - AROUND), Number(to) + AROUND);
		}

		/** Gives the words of a caption after this number others, also the one that is being written, but not `but`. */
		function renumber(clip, number, others, but = null) {
			const row = [...list.children].find((one) => one.dataset.clip === clip);
			for (const one of [...(row?.querySelectorAll("button.word") ?? []), ...(writing?.dataset.clip === clip ? [writing] : [])]) {
				if (one !== but && Number(one.dataset.number) > number) one.dataset.number = Number(one.dataset.number) + others;
			}
		}

		/** Writes the word into the project, and shows its caption as it is then. One that is refused is in question as before. */
		async function change(edit) {
			const { clip, number, was, text, place } = edit;
			let refused = null;
			try {
				await post("text.fix", { ...(fields.scene && { scene: fields.scene }), clip, word: number, was, text, person: true });
			} catch (error) {
				refused = error;
			}
			going.shift();
			if (refused) edit.back();
			await show(clip);
			if (refused) refuse(refused, place);
			else offer(was, text);
		}

		function refuse(error, place = "") {
			trouble.textContent = say(`Not changed: ${error.message}`, `Tidak diganti: ${error.message}`);
			trouble.dataset.place = place;
			trouble.hidden = false;
			note(error.message);
		}

		/** Shows a caption anew, or all of them. A word that is being written stays on the card. */
		async function show(clip) {
			const now = await load(clip ? { clip } : {}).catch(() => []);
			for (const caption of now) {
				const row = [...list.children].find((one) => one.dataset.clip === caption.clip);
				if (!row) continue;
				// The numbers there count with changes the project does not have yet.
				if (row.querySelector("input") || going.some((one) => one.clip === caption.clip)) late.add(caption.clip);
				else {
					late.delete(caption.clip);
					fill(row, caption);
				}
			}
			count();
		}

		/** The same word stands in other places: they can be changed with one press. */
		function offer(was, text) {
			more.replaceChildren();
			const key = keyOf(was);
			if (!key || !text || key === keyOf(text)) return;
			const others = [...list.querySelectorAll(".word")].filter((one) => keyOf(one.value || one.textContent) === key).length;
			if (!others) return;
			more.append(
				button(say(`"${was}" to "${text}" in ${others} more`, `"${was}" jadi "${text}" di ${others} tempat lagi`), async () => {
					more.replaceChildren();
					try {
						await post("text.fix", { ...(fields.scene && { scene: fields.scene }), heard: was, written: text, person: true });
					} catch (error) {
						refuse(error);
					}
					await show();
				}),
			);
		}

		list.addEventListener("click", (event) => {
			const word = event.target.closest("button.word");
			if (word) write(word);
		});
	}

	return { hear, review, close: shut };
}
