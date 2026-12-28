// Somebody who sends any message of any package, with fields like those the docs show, and who does what a refusal
// says. The same seed sends the same again.
import { loadWants } from "../../server/wants.js";
import { makeHost, REAL } from "../../web/host/tests/setup.mjs";
import { firstIn, learn, toldIn } from "./messages.mjs";
import { busy, FILES } from "./project.mjs";
import { clipsOf, tracksOf } from "./whole.mjs";

/** The files of the project of this round. */
let files = FILES;

if (!REAL) throw Error("CORE_WASM names no module");
const wants = loadWants();
const decoder = new TextDecoder();

const packOf = (name) => name.slice(0, name.indexOf("."));

export const textOf = (host) => {
	const { text } = host.save();
	return typeof text === "string" ? text : decoder.decode(text);
};

/** Numbers from 0 to 1 that a seed gives again. */
export function seeded(seed) {
	let state = Math.imul(seed, 0x9e3779b1) >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	next.below = (n) => Math.floor(next() * n);
	next.pick = (list) => list[next.below(list.length)];
	return next;
}

const reader = makeHost();
reader.open(busy(seeded(1)), { as: "writer", writer: "reader" });
export const messages = learn((name) => {
	const said = reader.message(name);
	return said.ok ? decoder.decode(said.body ?? said.text ?? new Uint8Array()) : "";
});
if (!messages.length) throw Error("no README names a message");
/** With ONLY=moments,sound three of four messages are of these packages. */
const ONLY = process.env.ONLY?.split(",") ?? [];
const chosen = messages.filter((m) => ONLY.includes(packOf(m.name)));
if (ONLY.length && !chosen.length) throw Error(`no message of ${ONLY}`);
const oneOf = (r) => (chosen.length && r.below(4) ? r.pick(chosen) : r.pick(messages));

/** What the samples use as the id of a clip: another clip of the project stands for it here. */
const IDS = new Set(messages.flatMap((m) => ["clip", "clips"].flatMap((k) => m.fields.get(k) ?? [])).flat());
// Fields nearly all messages know, and which of them each of these refuses.
for (const m of messages) m.no = ["clip", "person", "over", "scene"].filter((field) => new RegExp(`"${field}" (means|is no)`).test(reader.message(m.name, { [field]: field === "clip" ? "take" : field === "scene" ? "s" : true }).why ?? ""));

// Making a message

const TIMES = /^(at|from|to|start|end|by|until|seconds|duration|length|gap|delay|reach)$/;

function anyNumber(r, name, sample) {
	const seconds = () => (r.below(3) ? r.below(88) / 4 : r() * 22);
	if (sample !== undefined && r.below(3)) return r.below(2) ? sample : Math.round(sample * (0.5 + r()) * 100) / 100;
	switch (r.below(TIMES.test(name) ? 9 : 6)) {
		case 0: return sample ?? r.below(5);
		case 1: return Math.round((sample ?? 1) * (0.25 + r() * 2) * 100) / 100;
		case 2: return r();
		case 3: return r.below(5);
		case 4: return -(sample ?? r.below(20));
		case 5: return Math.round((r() - 0.5) * 2000) / 2;
		default: return seconds();
	}
}

function idsFor(name, project, scene) {
	const clips = clipsOf(scene).map((c) => c.id);
	if (/scene/.test(name)) return project.scenes.map((s) => s.id);
	if (/track/.test(name)) return tracksOf(scene).map((t) => t.id);
	if (/media|image|file/.test(name)) return files.map((f) => f.id);
	if (/^note$/.test(name)) return (scene.bookmarks ?? []).map((n) => n.id ?? "n1");
	if (/^(effect|mask)$/.test(name)) return clipsOf(scene).flatMap((c) => [...(c.effects ?? []), ...(c.masks ?? [])]).map((e) => e.id);
	return clips;
}

/** A value like the ones seen for this field: of the same shape, with other numbers and ids. */
function like(r, name, value, place) {
	if (typeof value === "number") return anyNumber(r, name, value);
	if (typeof value === "boolean") return r.below(4) ? value : !value;
	if (typeof value === "string") {
		if (/^(text|content|title|name|label|why|goal|#)/.test(name) || value.startsWith("#")) return value;
		const ids = idsFor(name, place.project, place.scene);
		// A name of the docs is some clip here; any other word is mostly what it says, or another one of this field.
		if (/^(clips?|media|scene|track|note)$/.test(name) || IDS.has(value)) return ids.length && r.below(30) ? r.pick(ids) : value;
		const words = (place.fields.get(name) ?? []).filter((v) => typeof v === "string" && !IDS.has(v));
		return r.below(12) === 0 && ids.length ? r.pick(ids) : words.length && r.below(2) ? r.pick(words) : value;
	}
	if (Array.isArray(value)) {
		const out = value.map((v) => like(r, name, v, place));
		if (r.below(5) === 0 && out.length) out.splice(r.below(out.length), 1);
		if (r.below(5) === 0 && value.length) out.push(like(r, name, r.pick(value), place));
		return out;
	}
	if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [idsFor("clip", place.project, place.scene).includes(k) || r.below(3) ? k : r.pick(idsFor("clip", place.project, place.scene)), like(r, k, v, place)]));
	return value;
}

/** A value for a field that no sample shows. */
function guess(r, name, place) {
	switch (r.below(5)) {
		case 0: return r.below(2) === 0;
		case 1: return r.pick(idsFor(name, place.project, place.scene).concat("none"));
		case 2: return [r(), r()];
		default: return anyNumber(r, name);
	}
}

const ODD = [null, "", [], {}, -1, 0, 1e300, "x", true, [null], 0.1 + 0.2];

/** A time that the clip of the message plays at: any other is mostly refused. */
function inClip(r, fields, scene) {
	const clip = clipsOf(scene).find((c) => c.id === (fields.clip ?? fields.clips?.[0]));
	if (!clip) return;
	const inside = (r.below(4) / 4 + r() / 8) * (clip.duration / 120000);
	for (const field of ["at", "from", "to"]) if (typeof fields[field] === "number" && r.below(2)) fields[field] = Math.round(100 * (inside + (r.below(2) ? clip.startTime / 120000 : 0))) / 100;
}

const instead = (value, old, now) => (value === old ? now : Array.isArray(value) ? value.map((v) => instead(v, old, now)) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, instead(v, old, now)])) : value);

/** What a writer sends that reads the refusal: what it says to send first, or the message put right. */
export function better(r, { writer, name, fields, body, tries = 0 }, why, project) {
	if (tries > 3 || r.below(5) === 0) return [];
	const scene = project.scenes.find((s) => s.id === (fields.scene ?? project.currentSceneId)) ?? project.scenes[0];
	const ids = new Set(clipsOf(scene).map((c) => c.id));
	const own = (told) => Object.fromEntries(Object.entries(told).map(([k, v]) => [k, IDS.has(v) && !ids.has(v) ? r.pick([...ids, "none"]) : v]));
	const next = { writer, name, fields: { ...fields, ...own(toldIn(why)) }, body, tries: tries + 1 };
	const first = firstIn(why);
	const no = /"(\w+)" means nothing here/.exec(why)?.[1];
	if (no) delete next.fields[no];
	// "There is no clip "x". Send one of: a, b": one of those in the place of x.
	const list = /"([^"]*)"[^.]*\.[^.:]*(?:Send one of|It has|There are|This scene has): ([^.]+)\./.exec(why);
	const words = list && !no && list[2].split(/, and \d+ more|, (?:or |and )?| or /).filter((word) => /^[\w~-]+$/.test(word));
	if (words?.length) next.fields = instead(next.fields, list[1], r.pick(words));
	// "Send "video" with the id of a clip": one of this kind, or as guessed.
	const missing = /"(\w+)" is missing|Send "(\w+)" (?:with|to)/.exec(why);
	const field = missing?.[1] ?? missing?.[2];
	if (field && JSON.stringify(next.fields[field]) === JSON.stringify(fields[field])) {
		const place = { project, scene, fields: messages.find((m) => m.name === name).fields };
		const seen = place.fields.get(field) ?? [];
		next.fields[field] = /ids? of (a|an|the) (new )?(picture|file|song)/.test(why) ? r.pick(files)?.id ?? "none" : seen.length ? like(r, field, r.pick(seen), place) : /ids? of/.test(why) ? r.pick([...ids, "none"]) : guess(r, field, place);
	}
	// "x is no multicam clip": another clip.
	else if (JSON.stringify(next.fields) === JSON.stringify(fields) && !first && fields.clip && ids.size && why.includes(`"${fields.clip}"`)) next.fields.clip = r.pick([...ids]);
	if (/after the first line/.test(why)) next.body = r.below(8) ? "earlier" : "{}";
	const known = first && first.name !== name && messages.find((m) => m.name === first.name);
	if (known) {
		const fields = Object.keys(first.fields).length ? own(first.fields) : known.samples.length ? own({ ...r.pick(known.samples), ...(next.fields.clip ? { clip: next.fields.clip } : {}) }) : {};
		return [{ writer, name: known.name, fields: { ...fields, ...(writer === "person" && !known.no.includes("person") ? { person: true } : {}) }, tries: tries + 1 }, next];
	}
	return JSON.stringify(next.fields) === JSON.stringify(fields) && next.body === body ? [] : [next];
}

export function anyMessage(r, project, writer, what = oneOf(r)) {
	const scene = r.below(8) === 0 ? r.pick(project.scenes) : project.scenes.find((s) => s.id === project.currentSceneId) ?? project.scenes[0];
	const place = { project, scene, fields: what.fields };
	const base = what.samples.length && r.below(10) ? r.pick(what.samples) : {};
	const fields = Object.fromEntries(Object.entries(base).map(([k, v]) => [k, like(r, k, v, place)]));
	const more = [...what.fields.keys()].filter((k) => !(k in fields));
	for (let n = r.below(3); n > 0 && more.length; n -= 1) {
		const [field] = more.splice(r.below(more.length), 1);
		const seen = what.fields.get(field);
		fields[field] = seen.length ? like(r, field, r.pick(seen), place) : guess(r, field, place);
	}
	const ids = clipsOf(scene).map((c) => c.id);
	if (ids.length && (("clip" in fields && r.below(4) === 0) || (!("clip" in fields) && !("clips" in fields) && r.below(3) === 0))) {
		delete fields.clip;
		if (r.below(3)) fields.clip = r.pick(ids);
		else fields.clips = [...new Set(Array.from({ length: 1 + r.below(4) }, () => r.pick(ids)))];
	}
	if (scene.id !== project.currentSceneId && !what.no.includes("scene")) fields.scene = scene.id;
	for (const field of what.no) if (field !== "scene" || fields.scene === scene.id) delete fields[field];
	if (writer === "person") {
		if (!what.no.includes("person")) fields.person = true;
	}
	else if (r.below(4) === 0 && !what.no.includes("over")) fields.over = true;
	if (r.below(20) === 0 && Object.keys(fields).length) fields[r.pick(Object.keys(fields))] = r.pick(ODD);
	// Clips this message was taken for before: a text for one about words.
	const good = (what.good ?? []).filter((id) => ids.includes(id));
	if (good.length && "clip" in fields && r.below(2)) fields.clip = r.pick(good);
	inClip(r, fields, scene);
	for (const taken of ["v", "do", "mode"]) delete fields[taken];
	return { writer, name: what.name, fields };
}

/** What is said in the videos, and how loud they are: somebody laughs at 14 s, and it is quiet from 20 to 24 s. */
const SAID = [["so", 0.5, 0.9], ["wait", 1, 1.4], ["ehm", 3, 3.3], ["look", 4.5, 5], ["haha", 14, 14.6], ["no", 15, 15.2], ["way", 15.3, 15.7], ["done", 25, 25.5]];
const SPOKEN = { film: SAID, phone: SAID.slice(2) };
/** Six steps of a chat, and at 20 s everybody writes. */
const CHAT = { film: { step: 5, counts: [2, 1, 2, 2, 30, 6], people: [2, 1, 2, 1, 22, 5], said: [[20, "haha", 9]] } };
const LOUD = { film: { step: 1, levels: Array.from({ length: 30 }, (_, i) => (i >= 14 && i < 16 ? -14 : i >= 20 && i < 24 ? -65 : -35)), quiet: [[20, 24]] } };

/** What the server would add. */
export function filled(name, fields, project, state) {
	const out = {};
	for (const thing of wants.of(name)) {
		if (thing === "now") out.now = "2026-01-02T03:04:05.000Z";
		if (thing === "files") out.files = files.filter((f) => f.width).map(({ id, width, height }) => ({ id, width, height }));
		if (thing === "gone") out.gone = [];
		if (thing === "media") out.media = FILES.map(({ id, kind, width, height, length }) => ({ id, name: id, kind, ...(length && { length }), ...(width && { width, height }) }));
		if (thing === "spoken") out.words = SPOKEN;
		if (thing === "loud") out.loud = LOUD;
		if (thing === "chat") out.chat = CHAT;
		if (thing === "words") out.words = [{ text: "Nobody", start: 0.5, end: 0.9 }, { text: "saw", start: 0.9, end: 1.1 }];
		if (thing === "facts") {
			const clip = project.scenes.flatMap(clipsOf).find((c) => c.id === fields.clip);
			const { id: _id, ...facts } = files.find((f) => f.id === (fields.media ?? clip?.mediaId)) ?? { kind: "video", width: 640, height: 480, length: 9, duration: 9 };
			Object.assign(out, facts);
		}
	}
	Object.assign(out, fields);
	for (const thing of ["kept", "library"]) if (wants.of(name).has(thing) && state[packOf(name)]?.[thing]) out[thing] = state[packOf(name)][thing];
	return out;
}

/** What a person changed after an agent in another project, often enough to be asked about: `habits` offers rules of it. */
const LEARNT = [["text", "params.fontSize", -4, "14"], ["sound", "params.volume", -8, "-20"], ["video", "start", 1, ""]].flatMap(([kind, field, by, to]) => [1, 2, 3].map((n) => ({ kind, field, by: by * (to ? 1 : n), ...(to && { to }), project: `before-${n}`, day: "2026-01-01" })));
/** What the server keeps for each package at the start: the files of the project, and what the person did before. */
export const startState = (now = FILES) => ((files = now), { habits: { library: { seen: LEARNT } }, media: { kept: { files: files.map(({ id, length, ...file }) => ({ id, name: id, path: `files/${id}`, ...file, ...(length ? { duration: length } : {}) })) } } });
export const keep = (state, name, got) => {
	for (const thing of ["kept", "library"]) if (got?.[thing] !== undefined) (state[packOf(name)] ??= {})[thing] = got[thing];
};

// Before the rounds each message is sent until it is taken twice, so that no guide has to show a whole one: what
// got through is a sample too. `case` is the project and all that was taken before the message and with it.
for (const [n, what] of messages.entries()) {
	const r = seeded(n + 1);
	const taken = [];
	for (let turn = 0; turn < 25 && taken.length < 2; turn += 1) {
		const text = busy(r);
		reader.open(text, { as: "writer", writer: "reader" });
		const state = startState();
		const did = [];
		const list = [anyMessage(r, JSON.parse(text), r.below(2) ? "person" : "agent", what)];
		for (let sent = 0; list.length && sent < 12; sent += 1) {
			const one = list.shift();
			const project = JSON.parse(textOf(reader));
			const sent = [one.name, filled(one.name, one.fields, project, state), one.body === "earlier" ? text : one.body];
			const { ok, got, why, send } = reader.message(...sent);
			keep(state, one.name, got);
			if (ok) did.push(sent);
			if (ok && one.name === what.name) {
				taken.push(one.fields);
				if (!what.case || (send?.length && !what.case.isStep)) what.case = { text, sent: [...did], isStep: Boolean(send?.length) };
			}
			else if (!ok) list.unshift(...better(r, one, why ?? "", project));
		}
	}
	what.samples.push(...taken);
	what.good = taken.map((fields) => fields.clip).filter(Boolean);
}
reader.dispose();
