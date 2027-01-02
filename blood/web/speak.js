// A voice from text (sound/README.md, "A voice from text"). The card has the words to say, the voice and how it should
// sound, and the key of the service that speaks: it goes to this server and is never seen here again but for its end. What
// was chosen last is used for "Read aloud" too. It is all loaded with the first press that asks for it.
import { where, report, send } from "./bridge.js";
import { SECOND } from "./media.js";
import { post } from "./projects.js";
import { refusedFor } from "./refusals.js";
import { makeRuns } from "./runs.js";
import { styleFrom } from "./aside.js";
import { say } from "./words.js";

const note = (text) => send({ kind: "note", text });
const ADDRESS = new URL("../speak", location.href).pathname;
/** What was chosen stays chosen on this computer. */
const CHOSEN = "speak.voice";
/** The most characters at once, as `sound.speak` takes them. */
const MOST = 5000;

/** How each voice sounds. */
const SOUNDS = {
	Kore: ["firm", "tegas"],
	Puck: ["upbeat", "ceria"],
	Charon: ["informative", "informatif"],
	Gacrux: ["mature", "dewasa"],
	Sulafat: ["warm", "hangat"],
	Leda: ["youthful", "muda"],
	Aoede: ["breezy", "ringan"],
	Zephyr: ["bright", "cerah"],
	Fenrir: ["excitable", "bersemangat"],
	Achird: ["friendly", "ramah"],
	Algieba: ["smooth", "halus"],
	Vindemiatrix: ["gentle", "lembut"],
};

const make = (tag, given = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), given);
	made.append(...inside);
	return made;
};
const button = (text, press, className = "") => {
	const made = make("button", { type: "button", className, textContent: text });
	made.addEventListener("click", press);
	return made;
};
const labelled = (text, field) => make("label", {}, make("span", { textContent: text }), field);

function recall() {
	try {
		return JSON.parse(localStorage.getItem(CHOSEN)) ?? {};
	} catch {
		return {};
	}
}

function remember(chosen) {
	try {
		localStorage.setItem(CHOSEN, JSON.stringify(chosen));
	} catch {
		// It is chosen again the next time.
	}
}

/** Asks who can speak, or changes the key. Fails with the reason. */
async function ask(message) {
	const response = await fetch(ADDRESS, message && { method: "POST", body: JSON.stringify(message) });
	const answer = await response.json().catch(() => ({ why: say("bopcut doesn't answer. Is it still running?", "bopcut tidak menjawab. Masih jalan?") }));
	if (!answer.ok) throw refusedFor(answer.why);
	return answer;
}

/** What is chosen, as far as the one who speaks now takes it. */
function chosenFor({ voices, style, speed }) {
	const was = recall();
	return {
		...(voices.some(({ id }) => id === was.voice) && { voice: was.voice }),
		...(style && was.style && { style: was.style }),
		...(speed && was.speed && was.speed !== 1 && { speed: was.speed }),
	};
}

let made = null;
/** Goes up with each voice from the card: the same words again are read anew. */
let turns = Date.now();

function theCard() {
	if (made) return made;
	styleFrom(new URL("./speak.css", import.meta.url).href);
	const runs = makeRuns("speak", () => say("Voice from text", "Suara dari teks"), { stays: true });
	const words = make("textarea", { maxLength: MOST, rows: 3, id: "speak-words" });
	const voice = make("select", { id: "speak-voice" });
	const style = make("input", { type: "text", maxLength: 500, id: "speak-style", placeholder: say("excited, a little fast", "bersemangat, agak cepat") });
	const speed = make("input", { type: "range", min: 0.5, max: 2, step: 0.05, value: 1, id: "speak-speed" });
	const [styled, paced] = [labelled(say("How it is said", "Cara bicaranya"), style), labelled(say("Speed", "Kecepatan"), speed)];
	const go = button(say("Speak", "Ucapkan"), speak, "go");
	const form = make("div", { className: "form" }, labelled(say("What to say", "Yang diucapkan"), words), labelled(say("Voice", "Suara"), voice), styled, paced, go);
	const key = make("input", { type: "password", autocomplete: "off", spellcheck: false, id: "speak-key" });
	const keyed = make("div", { className: "keyed" });
	runs.rows.prepend(form, keyed);
	let now = null;

	const keep = () => remember({ voice: voice.value, style: style.value.trim(), speed: Number(speed.value) });
	for (const one of [voice, style, speed]) one.addEventListener("change", keep);

	/** Does `work` and says what came of it. */
	const tries = async (work) => {
		try {
			await work();
		} catch (error) {
			note(error.message);
		}
	};
	const change = (message, told) =>
		tries(async () => {
			show(await ask(message));
			note(told);
		});

	function show(state) {
		now = state;
		form.hidden = !state.by;
		styled.hidden = !state.style;
		paced.hidden = !state.speed;
		voice.parentElement.hidden = state.voices.length < 2;
		const was = recall();
		voice.replaceChildren(...state.voices.map(({ id, name }) => make("option", { value: id, textContent: SOUNDS[id] && state.by !== "command" ? `${name}, ${say(...SOUNDS[id])}` : name })));
		if (state.voices.some(({ id }) => id === was.voice)) voice.value = was.voice;
		style.value = was.style ?? "";
		speed.value = was.speed ?? 1;
		keyed.replaceChildren();
		if (state.by === "command") return;
		if (state.by) {
			const whose = state.by === "google" ? "Google" : "OpenRouter";
			keyed.append(
				make("p", { className: "quiet", textContent: say(`The text goes to ${whose}, and the voice back there once to find when each word is said.`, `Teksnya dikirim ke ${whose}, lalu suaranya sekali lagi untuk mencari waktu tiap kata.`) }),
				...(state.by === "google" ? [make("p", { className: "quiet", textContent: say("With a free key Google may use it to improve its products.", "Dengan API key gratis, Google boleh memakainya untuk memperbaiki produknya.") })] : []),
				make("p", { textContent: say(`${whose} key, ends in ${state.hint}`, `API key ${whose}, berakhiran ${state.hint}`) }),
				make("div", { className: "row" }, button(say("Test", "Tes"), () => change({ test: true }, say("The key works.", "API key-nya jalan."))), button(say("Remove", "Hapus"), () => change({ key: "" }, say("The key is gone.", "API key-nya sudah dihapus.")))),
			);
			return;
		}
		const save = button(say("Save", "Simpan"), () => {
			const text = key.value.trim();
			if (!text) return key.focus();
			key.value = "";
			change({ key: text }, say("Saved.", "Tersimpan."));
		}, "go");
		keyed.append(
			make("p", { textContent: say("Paste a key of Google or OpenRouter. Google has a free one.", "Tempel API key Google atau OpenRouter. Google punya yang gratis.") }),
			labelled(say("Your key", "API key kamu"), key),
			save,
			make("p", { className: "quiet", textContent: say("It stays on this computer.", "API key-nya tetap di komputer ini.") }),
		);
	}
	key.addEventListener("keydown", ({ key: pressed }) => pressed === "Enter" && keyed.querySelector(".go")?.click());

	function speak() {
		const text = words.value.trim();
		if (!text) return words.focus();
		keep();
		turns += 1;
		// Where the playhead is now, also when it goes on meanwhile.
		const { playhead } = report();
		tries(async () => speakFor(await post("sound.speak", { scene: where().scene, text, at: playhead / SECOND, ...chosenFor(now), anew: turns, lang: say("en", "id"), person: true })));
	}

	made = {
		runs,
		show,
		async open() {
			show(await ask());
			runs.room.open();
			(now.by ? words : key).focus();
		},
	};
	return made;
}

/** Opens the card. */
export const openSpeaker = () => theCard().open();

/** Carries out an answer with `"needs":["voiced"]`: has the texts spoken, and sends the message again with the voices. */
export async function speakFor(got) {
	const { send: message, ...asked } = got;
	const { v: _v, do: name, mode: _m, ...fields } = message;
	const state = await ask();
	const card = theCard();
	if (!state.by) {
		card.show(state);
		card.runs.room.open();
		return note(say("This needs a key of Google or OpenRouter.", "Ini butuh API key Google atau OpenRouter."));
	}
	// A text of the timeline is read as the card was set last.
	const how = got.texts.some(({ clip }) => clip) ? chosenFor(state) : {};
	const wish = { ...how, ...asked };
	const key = JSON.stringify(got.texts.map(({ clip, text }) => [clip, text]));
	if (card.runs.has(key)) return note(say("This is being read already.", "Yang ini sedang dibacakan."));
	const [{ text }] = got.texts;
	const named = `${text.slice(0, 40)}${text.length > 40 ? "…" : ""}`;
	const { stopped, fields: more, notes = [] } = await card.runs.work({ key, named, name, fields: { ...fields, ...how }, asked: wish });
	if (stopped) note(say("Stopped.", "Dihentikan."));
	if (!more) return;
	const done = await post(name, { ...fields, ...how, voiced: more.voiced });
	if (done?.left) return note(say("Some texts changed meanwhile. Their voices are only in the media.", "Sebagian teks sudah berubah. Suaranya cuma ada di media."));
	note(notes[0] ?? say("The voice is on the timeline.", "Suaranya ada di timeline."));
}
