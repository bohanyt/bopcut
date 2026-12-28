// The card for cutouts alone in a page: everything but the models, for which a stand-in works, and a small project in place
// of the editor's. `window.trial` is for run.mjs.
import { cutoutCard } from "/cutout/card.js";
import { Cutouts, whyNot } from "/cutout/cutout.js";

const reply = (status, value) => ({ status, ok: status < 300, json: async () => value });
const element = document.getElementById("room");

/** What the server says to each question for a model, the last one from then on. */
let fetched = [202, 202, 200];
const here = new Set();
const trial = { notes: [], posts: [], places: [], shares: [], kept: [], asked: [], boxes: [], gpu: { requestAdapter: async () => ({ info: { isFallbackAdapter: false } }) }, serve: (states) => { fetched = states; here.clear(); } };
const MODELS = [{ id: "library", bytes: 27e6, site: "library.example" }, { id: "characters", bytes: 176e6 }, { id: "follow", bytes: 65e6 }];

const cutouts = new Cutouts({
	address: (media) => `/media/${media}`,
	keep: async (file, { name }) => {
		trial.kept.push([name, file.type]);
		return "take-mask";
	},
	start: () => new Worker("/cutout/stand-in.js", { type: "module" }),
	reader: () => "",
	fetch: async (address, { method = "GET" } = {}) => {
		if (method === "GET") return reply(200, { ok: true, models: MODELS.map((one) => ({ site: "models.example", ...one, here: 0, ready: here.has(one.id), offered: true })) });
		const id = address.split("/").at(-1);
		trial.asked.push(id);
		if (here.has(id)) return reply(200, { ok: true });
		const status = fetched.length > 1 ? fetched.shift() : fetched[0];
		if (status === 200) here.add(id);
		return reply(status, status === 202 ? { ok: true, fetching: { part: 0.4, left: 130 } } : status === 200 ? { ok: true } : { ok: false, kind: "away", why: "There is no internet." });
	},
	pause: 300,
	can: () => whyNot(trial.gpu),
});

const card = cutoutCard({
	room: {
		element,
		open: () => { element.hidden = false; trial.places.push("open"); },
		small: () => trial.places.push("small"),
		close: () => { element.hidden = true; trial.places.push("closed"); },
		progress: (share) => trial.shares.push(share),
	},
	cutouts,
	post: async (name, fields) => {
		trial.posts.push({ do: name, ...fields });
		return {};
	},
	box: async (clip) => trial.boxes.push(clip),
	say: (english, indonesian) => (document.documentElement.lang === "id" ? indonesian : english),
	note: (text) => trial.notes.push(text),
});
trial.begin = (more = {}) => {
	trial.over = false;
	const got = { needs: ["mask"], clip: "take", media: "take", kind: "video", what: "characters", from: 1, to: 9, look: 4, send: { v: 1, do: "cutout.make", clip: "take", of: "take" }, ...more };
	card.cut(got).then(() => { trial.over = true; });
};
window.trial = trial;
