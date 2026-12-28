// The card for captions from speech alone in a page: the engine with the stand-in for the model, and a small
// project in place of the editor's. `window.trial` is for run.mjs.
import { speechCard } from "/speech/card.js";
import { Speech } from "/speech/speech.js";

const RATE = 16_000;
const reply = (status, value) => ({ status, ok: status < 300, json: async () => value });
const store = new Map();
const memory = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
const element = document.getElementById("room");

/** What the server says to each question for the model, the last one from then on. */
let fetched = [202, 202, 202, 202, 200];
let ready = false;
const trial = { notes: [], posts: [], played: [], places: [], shares: [], pause: 500, serve: (states) => { fetched = states; ready = false; } };

/** Whether nobody is there to ask. */
let gone = false;
trial.gone = (now) => { gone = now; };

/** Why the heard words can't be kept. */
let unkept = "";
trial.keepNone = (why) => { unkept = why; };

/** Why the next correction is refused, a moment after it was sent. */
let refusal = "";
trial.refuse = (why) => { refusal = why; };

/** The words of the file as they were kept, and the captions made of them. */
let kept = [];
let captions = [];

const speech = new Speech({
	rules: async (name, fields) => {
		if (name === "speech") {
			const write = [];
			for (let at = fields.from; at < fields.until; at += 10) write.push({ from: at, until: Math.min(at + 10, fields.until), hear: [at, Math.min(at + 10, fields.until)] });
			return { write };
		}
		await new Promise((done) => setTimeout(done, trial.pause));
		return { words: fields.segments[0].words, heard: [[fields.from, fields.until]] };
	},
	sound: async (_file, from, until) => new Float32Array(Math.round((until - from) * RATE)).fill(0.4),
	keep: async (_file, words) => {
		if (unkept) throw Error(unkept);
		kept.push(...words);
	},
	start: () => new Worker("/speech/stand-in.js", { type: "module" }),
	fetch: async (_address, { method = "GET" } = {}) => {
		if (gone) throw TypeError("Failed to fetch");
		if (method === "GET") return reply(200, { ok: true, models: [{ id: "small", bytes: 249e6, here: 0, ready, offered: true, site: "models.example" }, { id: "base", bytes: 77e6, here: 0, ready: false, offered: true, site: "models.example" }] });
		const status = fetched.length > 1 ? fetched.shift() : fetched[0];
		if (status === 200) ready = true;
		return reply(status, status === 202 ? { ok: true, fetching: { part: 0.4, bytes: 100e6, of: 249e6, left: 130 } } : status === 200 ? { ok: true } : { ok: false, kind: "away", why: "There is no internet." });
	},
	pause: 500,
	memory,
});

const does = {
	"text.press"() {
		captions = [];
		for (let i = 0; i < kept.length; i += 3) captions.push({ clip: `cap-${i / 3 + 1}`, words: kept.slice(i, i + 3).map((word) => [...word]) });
	},
	"text.fix"({ clip, word, was, text, heard, written }) {
		if (heard) {
			for (const one of captions.flatMap(({ words }) => words)) if (one[0] === heard) one.splice(0, 4, written, one[1], one[2], 1);
			return;
		}
		const { words } = captions.find((one) => one.clip === clip);
		if (words[word - 1][0] !== was) throw Error(`It is "${words[word - 1][0]}".`);
		const [, from, to] = words[word - 1];
		words.splice(word - 1, 1, ...text.split(" ").filter(Boolean).map((one) => [one, from, to, 1]));
	},
};

trial.card = speechCard({
	room: {
		element,
		open: () => { element.hidden = false; trial.places.push("open"); },
		small: () => trial.places.push("small"),
		close: () => { element.hidden = true; trial.places.push("closed"); },
		progress: (share) => trial.shares.push(share),
	},
	speech,
	memory,
	ask: async (_name, { clip }) => ({
		captions: captions.filter((one) => !clip || one.clip === clip).map((one) => ({ clip: one.clip, words: one.words.map(([text, from, to, sure], i) => [i + 1, text, from, to, sure <= 0.5 ? 1 : 0]) })),
	}),
	post: async (name, fields) => {
		trial.posts.push({ do: name, ...fields });
		if (refusal) {
			const why = refusal;
			refusal = "";
			await new Promise((done) => setTimeout(done, 1500));
			throw Error(why);
		}
		does[name](fields);
		return {};
	},
	say: (english, indonesian) => (document.documentElement.lang === "id" ? indonesian : english),
	note: (text) => trial.notes.push(text),
	play: (from, to) => trial.played.push([from, to]),
});
trial.begin = (seconds) => {
	kept = [];
	trial.over = false;
	const hear = [{ media: "take", name: "take 1.mp4", from: 0, until: seconds }];
	trial.card.hear({ needs: ["heard"], hear, send: { do: "text.press", key: "caption", clips: [] } }).then(() => { trial.over = true; });
};
window.trial = trial;
