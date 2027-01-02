// Random messages of all feature packages on one made-up project, by a person and two agents, each with a copy
// of their own and the log between them:
//   CORE_WASM=core.wasm node check/random/run.mjs [FIRST] [COUNT] [MINUTES]
//   CORE_WASM=core.wasm node check/random/run.mjs SEED          one seed again, with all that was sent
//   CORE_WASM=core.wasm node check/random/run.mjs old [MINUTES] the same on the projects of old.mjs, 200 messages on each
//   CORE_WASM=core.wasm node check/random/run.mjs old NAME TURN one of them again
// After each message nothing is broken (whole.mjs), a refusal changed nothing, and all copies are the same. At
// the end the steps go back one by one, and every project before is there again: all by the person, whose undo takes
// what happened last, also of an agent, or each by whom made it.
import { readFileSync } from "node:fs";
import { makeHost } from "../../web/host/tests/setup.mjs";
import { filesOf, oldProjects } from "./old.mjs";
import { busy, FILES } from "./project.mjs";
import { clipsOf, mayTake, takenBetween, wrongIn } from "./whole.mjs";
import { anyMessage, better, filled, keep, messages, seeded, startState, textOf } from "./writer.mjs";

const isOld = process.argv[2] === "old";
const olds = isOld ? oldProjects() : [];
const [what = "4", turn = "1"] = isOld ? process.argv.slice(3) : [];
const named = olds.findIndex((old) => old.name === what);
if (isOld && named < 0 && !(Number(what) > 0)) throw Error(`there is no old project "${what}"`);
const [first = 1, count = 1, minutes = 4] = !isOld ? process.argv.slice(2).map(Number) : named < 0 ? [1, Number.POSITIVE_INFINITY, Number(what)] : [(Number(turn) - 1) * olds.length + named + 1, 1, 4];
const one = isOld ? named >= 0 : process.argv.length === 3;
const STEPS = isOld ? 200 : 24;
const WRITERS = ["person", "agent-1", "agent-2"];

class Broken extends Error {}
const need = (is, why) => {
	if (!is) throw new Broken(typeof why === "function" ? why() : why);
};

// One round

const count_ = new Map();
const counted = (name) => {
	if (!count_.has(name)) count_.set(name, { sent: 0, said: 0, done: 0, why: "" });
	return count_.get(name);
};

/** Sends the messages that `next` gives, and takes all back. `next` gets the project and answers null at the end. */
function round({ text, isWhole }, next, told) {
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
		const textOfStart = now;
		const start = JSON.parse(now);
		// Clips that lay on each other in the file may do so, and pieces of them.
		const isLapped = wrongIn(start).some((line) => / lie on each other /.test(line));
		if (isWhole) {
			const other = firstDifference(JSON.parse(text), start);
			need(!other, () => `opened and saved it is another project: ${other}`);
		}
		const writers = new Map(WRITERS.map((writer) => [writer, open({ as: "writer", writer }, now)]));
		const state = startState(isOld ? filesOf(start) : FILES);
		const steps = [];
		// What the person did, a line each: the server hands it to habits.gather.
		const walked = [];
		const pass = (writer, answer) => {
			for (const step of answer.send ?? []) {
				if (writer === "person") walked.push(typeof step === "string" ? step : new TextDecoder().decode(step));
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
			const { ok, ...answer } = host.message(message.name, filled(message.name, message.fields, JSON.parse(now), state), message.name === "habits.gather" ? walked.join("\n") : message.body === "earlier" ? text : message.body);
			told?.(message, { ok, ...answer }, JSON.parse(now));
			need(answer.kind !== "trap" && answer.kind !== "broken" && answer.kind !== "lost", () => `trap: ${answer.why ?? answer.kind}`);
			const c = counted(message.name);
			// A panel answers so for a press on something that it does not show.
			if (answer.kind === "call") {
				c.missed = (c.missed ?? 0) + 1;
				need(textOf(host) === now, "a message that is not there changed the project");
				continue;
			}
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
			// Who brings the project of the beginning back has again what was wrong in it.
			const before = new Set([now, ...(message.body === "earlier" ? [textOfStart] : [])].flatMap((text) => wrongIn(JSON.parse(text))));
			const wrong = wrongIn(JSON.parse(after)).filter((line) => !before.has(line) && !(isLapped && / lie on each other /.test(line)));
			need(!wrong.length, () => wrong.slice(0, 3).join("; "));
			// What was not there in the earlier version goes when it is taken back.
			const mayGo = (id) => message.name === "review.back" && !start.scenes.some((scene) => clipsOf(scene).some((c) => c.id === id));
			const taken = mayTake(message.name) ? [] : takenBetween(JSON.parse(now), JSON.parse(after)).filter((id) => !mayGo(id));
			need(!taken.length, () => `a clip is gone: "${taken.join('", "')}"`);
			steps.push([message.writer, answer.seq, now]);
			now = after;
		}
		const again = open({ as: "writer", writer: "again" }, now);
		need(textOf(again) === now, "saved, loaded and saved again it is another file");
		const isByPerson = steps.length % 2 === 0;
		while (steps.length) {
			const [maker, step, was] = steps.pop();
			const writer = isByPerson ? "person" : maker;
			const answer = isByPerson ? writers.get(writer).undo("strict") : writers.get(writer).undo("strict", step);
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
function fails(from, list) {
	let i = 0;
	try {
		round(from, () => list[i++] ?? null);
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
function shorter(from, list, why) {
	const until = Date.now() + (isOld ? 20000 : 5000);
	// Many at once first: of 200 messages most have nothing to do with it.
	for (let many = list.length >> 1 || 1; ; many >>= 1) {
		for (let i = list.length - many; i > -many && Date.now() < until; i -= many) {
			const less = list.toSpliced(Math.max(i, 0), many + Math.min(i, 0));
			const now = fails(from, less);
			if (now && kindOf(now) === kindOf(why)) list = less;
		}
		if (many <= 1) return list;
	}
}

const ends = Date.now() + minutes * 60000;
const goesOn = (seed) => Date.now() < ends || (isOld && seed <= olds.length);
/** What to say to have this round again. */
const called = (seed) => (isOld ? `"${olds[(seed - 1) % olds.length].name}" ${Math.ceil(seed / olds.length)}` : `seed ${seed}`);
const found = new Map();
let seed = first;
for (; seed < first + (one ? 1 : count) && goesOn(seed); seed += 1) {
	const r = seeded(seed * 7919);
	const from = isOld ? olds[(seed - 1) % olds.length] : { text: busy(r) };
	const list = [];
	const waiting = [];
	try {
		round(
			from,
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
			const least = error instanceof Broken ? shorter(from, list, error.message) : list;
			found.set(kind, { seeds: [seed], why: error instanceof Broken ? fails(from, least) ?? error.message : error.stack, least });
		}
	}
}

console.log(`${seed - first} rounds ${isOld ? `on ${olds.length} old projects` : `from seed ${first}`}, ${messages.length} messages of ${new Set(messages.map((m) => m.name.split(".")[0])).size} packages`);
const rows = [...count_].sort();
console.log(`${rows.reduce((n, [, c]) => n + c.sent, 0)} sent, ${rows.reduce((n, [, c]) => n + c.done, 0)} made a step, ${rows.reduce((n, [, c]) => n + c.said, 0)} only answered`);
const never = messages.filter((m) => !(count_.get(m.name)?.done || count_.get(m.name)?.said));
if (never.length) console.log(`Never got through:\n${never.map((m) => `  ${m.name} (${count_.get(m.name)?.sent ?? 0} sent) ${count_.get(m.name)?.why ?? ""}`).join("\n")}`);
for (const one of found.values()) one.known = KNOWN.find((known) => known.says.test(one.why) && one.least.some((m) => known.sent.test(`${m.name} ${JSON.stringify(m.fields)}`)));
for (const { seeds, why, least, known } of [...found.values()].sort((a, b) => !b.known - !a.known)) {
	console.log(`\n${known ? `known (${known.why}): ` : "FAILED "}${called(seeds[0])}${seeds.length > 1 ? ` (and ${seeds.length - 1} more: ${seeds.slice(1, 6).map(called).join(", ")})` : ""}: ${why}`);
	for (const m of least) console.log(`  ${m.writer}: ${m.name} ${JSON.stringify(m.fields)}`.slice(0, 500));
}
const missing = one ? [] : messages.map((m) => m.name).filter((name) => count_.get(name)?.missed && !count_.get(name).sent);
for (const name of missing) console.log(`\nFAILED a README names ${name}, and there is no such message`);
const bad = [...found.values()].filter((one) => !one.known).length + missing.length;
console.log(`\n${bad} kind(s) of failure${bad < found.size ? `, and ${found.size - bad} of known.txt` : ""}. One again: node check/random/run.mjs ${isOld ? "old NAME TURN" : "SEED"}`);
process.exit(bad ? 1 : 0);
