// Random messages of all feature packages on one made-up project, by a person and two agents, each with a copy
// of their own and the log between them:
//   CORE_WASM=core.wasm node check/random/run.mjs [FIRST] [COUNT] [MINUTES]
//   CORE_WASM=core.wasm node check/random/run.mjs SEED          one seed again, with all that was sent
// After each message nothing is broken (whole.mjs), a refusal changed nothing, and all copies are the same. At
// the end the steps go back one by one, each by whom made it, and every project before is there again.
import { readFileSync } from "node:fs";
import { loadWants } from "../../server/wants.js";
import { makeHost, REAL } from "../../web/host/tests/setup.mjs";
import { firstIn, learn, toldIn } from "./messages.mjs";
import { busy, FILES } from "./project.mjs";
import { clipsOf, tracksOf, wrongIn } from "./whole.mjs";

if (!REAL) throw Error("CORE_WASM names no module");
const [first = 1, count = 1, minutes = 4] = process.argv.slice(2).map(Number);
const one = process.argv.length === 3;
const STEPS = 24;
const wants = loadWants();
const decoder = new TextDecoder();
const WRITERS = ["person", "agent-1", "agent-2"];

const packOf = (name) => name.slice(0, name.indexOf("."));

const textOf = (host) => {
	const { text } = host.save();
	return typeof text === "string" ? text : decoder.decode(text);
};

/** Numbers from 0 to 1 that a seed gives again. */
function seeded(seed) {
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

class Broken extends Error {}
const need = (is, why) => {
	if (!is) throw new Broken(typeof why === "function" ? why() : why);
};

const reader = makeHost();
reader.open(busy(seeded(1)), { as: "writer", writer: "reader" });
const messages = learn((name) => {
	const said = reader.message(name);
	return said.ok ? decoder.decode(said.body ?? said.text ?? new Uint8Array()) : "";
});
if (!messages.length) throw Error("no README names a message");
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
	if (/media|image|file/.test(name)) return FILES.map((f) => f.id);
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
function better(r, { writer, name, fields, body, tries = 0 }, why, project) {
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
		next.fields[field] = /ids? of (a|an|the) (new )?(picture|file|song)/.test(why) ? r.pick(FILES).id : seen.length ? like(r, field, r.pick(seen), place) : /ids? of/.test(why) ? r.pick([...ids, "none"]) : guess(r, field, place);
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

function anyMessage(r, project, writer, what = r.pick(messages)) {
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

/** What the server would add. */
function filled(name, fields, project, state) {
	const out = {};
	for (const thing of wants.of(name)) {
		if (thing === "now") out.now = "2026-01-02T03:04:05.000Z";
		if (thing === "files") out.files = FILES.filter((f) => f.width).map(({ id, width, height }) => ({ id, width, height }));
		if (thing === "gone") out.gone = [];
		if (thing === "words") out.words = [{ text: "Nobody", start: 0.5, end: 0.9 }, { text: "saw", start: 0.9, end: 1.1 }];
		if (thing === "facts") {
			const clip = project.scenes.flatMap(clipsOf).find((c) => c.id === fields.clip);
			const { id: _id, ...facts } = FILES.find((f) => f.id === (fields.media ?? clip?.mediaId)) ?? { kind: "video", width: 640, height: 480, length: 9, duration: 9 };
			Object.assign(out, facts);
		}
	}
	Object.assign(out, fields);
	for (const thing of ["kept", "library"]) if (wants.of(name).has(thing) && state[packOf(name)]?.[thing]) out[thing] = state[packOf(name)][thing];
	return out;
}

/** What the server keeps for each package at the start: the files of the project. */
const startState = () => ({ media: { kept: { files: FILES.map(({ id, length, ...file }) => ({ id, name: id, path: `files/${id}`, ...file, ...(length ? { duration: length } : {}) })) } } });
const keep = (state, name, got) => {
	for (const thing of ["kept", "library"]) if (got?.[thing] !== undefined) (state[packOf(name)] ??= {})[thing] = got[thing];
};

// Before the rounds each message is sent until it is taken twice, so that no guide has to show a whole one: what
// got through is a sample too.
for (const [n, what] of messages.entries()) {
	const r = seeded(n + 1);
	const taken = [];
	for (let turn = 0; turn < 25 && taken.length < 2; turn += 1) {
		const text = busy(r);
		reader.open(text, { as: "writer", writer: "reader" });
		const state = startState();
		const list = [anyMessage(r, JSON.parse(text), r.below(2) ? "person" : "agent", what)];
		for (let sent = 0; list.length && sent < 12; sent += 1) {
			const one = list.shift();
			const project = JSON.parse(textOf(reader));
			const { ok, got, why } = reader.message(one.name, filled(one.name, one.fields, project, state), one.body === "earlier" ? text : one.body);
			keep(state, one.name, got);
			if (ok && one.name === what.name) taken.push(one.fields);
			else if (!ok) list.unshift(...better(r, one, why ?? "", project));
		}
	}
	what.samples.push(...taken);
	what.good = taken.map((fields) => fields.clip).filter(Boolean);
}
reader.dispose();

// One round

const count_ = new Map();
const counted = (name) => {
	if (!count_.has(name)) count_.set(name, { sent: 0, said: 0, done: 0, why: "" });
	return count_.get(name);
};

/** Sends the messages that `next` gives, and takes all back. `next` gets the project and answers null at the end. */
function round(text, next, told) {
	const hosts = [];
	const open = (options, from) => {
		const host = makeHost();
		hosts.push(host);
		const opened = host.open(from, options);
		need(opened.ok, () => `the project does not open: ${opened.why}`);
		return host;
	};
	try {
		const log = open({ as: "log" }, text);
		let now = textOf(log);
		const writers = new Map(WRITERS.map((writer) => [writer, open({ as: "writer", writer }, now)]));
		const state = startState();
		const steps = [];
		const pass = (writer, answer) => {
			for (const step of answer.send ?? []) {
				const got = log.propose(step);
				need(got.ok && got.answer === "accepted", () => `the log does not take the step: ${got.why ?? got.answer}`);
				for (const [name, host] of writers) {
					const has = host.receive(got.number, got.step);
					need(has.ok && !has.told, () => `the copy of ${name} does not take the step: ${has.why ?? JSON.stringify(has.told)}`);
				}
			}
		};
		const same = (why) => {
			const text = textOf(log);
			for (const [name, host] of writers) need(textOf(host) === text, `${why}: the copy of ${name} is another one than that of the log`);
			return text;
		};
		for (let message = next(JSON.parse(now)); message; message = next(JSON.parse(now))) {
			const host = writers.get(message.writer);
			const { ok, ...answer } = host.message(message.name, filled(message.name, message.fields, JSON.parse(now), state), message.body === "earlier" ? text : message.body);
			told?.(message, { ok, ...answer }, JSON.parse(now));
			need(answer.kind !== "trap" && answer.kind !== "broken" && answer.kind !== "lost", () => `trap: ${answer.why ?? answer.kind}`);
			need(answer.kind !== "call", () => `a README names this message, and there is none: ${answer.why}`);
			const c = counted(message.name);
			c.sent += 1;
			if (!ok) c.why = answer.why;
			if (!ok) need(typeof answer.why === "string" && answer.why.length > 5, "a refusal without a reason");
			need(ok || !answer.send?.length, "a refusal sends a step");
			keep(state, message.name, answer.got);
			if (!answer.send?.length) {
				need(textOf(host) === now, ok ? "an answer without a step changed the project" : `a refusal changed the project (${answer.why})`);
				if (ok) c.said += 1;
				continue;
			}
			pass(message.writer, answer);
			c.done += 1;
			const after = same("after the step");
			const before = new Set(wrongIn(JSON.parse(now)));
			const wrong = wrongIn(JSON.parse(after)).filter((line) => !before.has(line));
			need(!wrong.length, () => wrong.slice(0, 3).join("; "));
			steps.push([message.writer, now]);
			now = after;
		}
		const again = open({ as: "writer", writer: "again" }, now);
		need(textOf(again) === now, "saved, loaded and saved again it is another file");
		while (steps.length) {
			const [writer, was] = steps.pop();
			const answer = writers.get(writer).undo("strict");
			need(answer.ok, () => `undo ${steps.length + 1} is refused: ${answer.why}`);
			pass(writer, answer);
			const back = same("after undo");
			// A field that went and came back can stand at another place of its record.
			const other = back === was ? "" : firstDifference(JSON.parse(was), JSON.parse(back));
			need(!other, `undo ${steps.length + 1} does not give the project before: ${other}`);
		}
	} finally {
		for (const host of hosts) host.dispose();
	}
}

function firstDifference(a, b, at = "") {
	if (JSON.stringify(a) === JSON.stringify(b)) return "";
	if (!a || !b || typeof a !== "object" || typeof b !== "object") return `${at} was ${JSON.stringify(a)}, is ${JSON.stringify(b)}`.slice(0, 300);
	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
		const found = firstDifference(a[key], b[key], at ? `${at}.${key}` : key);
		if (found) return found;
	}
	return "";
}

/** The error of a round, or null. */
function fails(text, list) {
	let i = 0;
	try {
		round(text, () => list[i++] ?? null);
		return null;
	} catch (error) {
		return error.message;
	}
}

/** What is on its way to be put right: `known.txt`. */
const KNOWN = readFileSync(new URL("known.txt", import.meta.url), "utf8").split(/\r?\n/).filter((line) => line && !line.startsWith("#")).map((line) => {
	const [sent, says, why] = line.split(" | ");
	return { sent: new RegExp(sent), says: new RegExp(says), why };
});

/** What a failure is about, without its ids and numbers. */
const kindOf = (why) => why.replace(/"[^"]*"/g, '""').replace(/\b[\w~:+-]*\d[\w~:+.-]*\b/g, "#").replace(/^(\S+)( and \S+)? (lie|has|goes|lasts|shows)/, "$3").slice(0, 60);

/** Leaves out messages, as long as the round fails in the same way. */
function shorter(text, list, why) {
	const until = Date.now() + 5000;
	for (let i = list.length - 1; i >= 0 && Date.now() < until; i -= 1) {
		const less = list.toSpliced(i, 1);
		const now = fails(text, less);
		if (now && kindOf(now) === kindOf(why)) list = less;
	}
	return list;
}

const ends = Date.now() + minutes * 60000;
const found = new Map();
let seed = first;
for (; seed < first + (one ? 1 : count) && Date.now() < ends; seed += 1) {
	const r = seeded(seed * 7919);
	const text = busy(r);
	const list = [];
	const waiting = [];
	try {
		round(
			text,
			(project) => {
				if (list.length >= STEPS) return null;
				list.push(waiting.shift() ?? anyMessage(r, project, r.pick(WRITERS)));
				return list.at(-1);
			},
			(m, a, project) => {
				if (!a.ok && a.why) waiting.unshift(...better(r, m, a.why, project));
				if (one) console.log(`${m.writer}: ${m.name} ${JSON.stringify(m.fields)}\n   ${a.ok ? `ok ${JSON.stringify(a.got ?? {})}${a.send?.length ? " (a step)" : ""}` : `${a.kind}: ${a.why}`}`.slice(0, 700));
			},
		);
	} catch (error) {
		const kind = `${list.at(-1)?.name} ${kindOf(error.message)}`;
		const again = found.get(kind);
		if (again) again.seeds.push(seed);
		else {
			const least = error instanceof Broken ? shorter(text, list, error.message) : list;
			found.set(kind, { seeds: [seed], why: error instanceof Broken ? fails(text, least) ?? error.message : error.stack, least });
		}
	}
}

console.log(`${seed - first} rounds from seed ${first}, ${messages.length} messages of ${new Set(messages.map((m) => m.name.split(".")[0])).size} packages`);
const rows = [...count_].sort();
console.log(`${rows.reduce((n, [, c]) => n + c.sent, 0)} sent, ${rows.reduce((n, [, c]) => n + c.done, 0)} made a step, ${rows.reduce((n, [, c]) => n + c.said, 0)} only answered`);
const never = messages.filter((m) => !(count_.get(m.name)?.done || count_.get(m.name)?.said));
if (never.length) console.log(`Never got through:\n${never.map((m) => `  ${m.name} (${count_.get(m.name)?.sent ?? 0} sent) ${count_.get(m.name)?.why ?? ""}`).join("\n")}`);
for (const one of found.values()) one.known = KNOWN.find((known) => known.says.test(one.why) && one.least.some((m) => known.sent.test(`${m.name} ${JSON.stringify(m.fields)}`)));
for (const { seeds, why, least, known } of [...found.values()].sort((a, b) => !b.known - !a.known)) {
	console.log(`\n${known ? `known (${known.why}): ` : "FAILED "}seed ${seeds[0]}${seeds.length > 1 ? ` (and ${seeds.length - 1} more: ${seeds.slice(1, 6).join(" ")})` : ""}: ${why}`);
	for (const m of least) console.log(`  ${m.writer}: ${m.name} ${JSON.stringify(m.fields)}`.slice(0, 500));
}
const bad = [...found.values()].filter((one) => !one.known).length;
console.log(`\n${bad} kind(s) of failure${bad < found.size ? `, and ${found.size - bad} of known.txt` : ""}. One again: node check/random/run.mjs SEED`);
process.exit(bad ? 1 : 0);
