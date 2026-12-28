// What every check of the host starts from. With CORE_WASM set to the module of the checks (the
// package `corecheck`), the checks run against it; without, against the stand-in. The module that
// ships can be named too: it has no call that traps on purpose, so only the checks without one pass.
import { readFileSync } from "node:fs";
import { Host } from "../host.js";
import { compile, Module } from "../module.js";
import { fakeInstance } from "./fake-core.mjs";

export const REAL = process.env.CORE_WASM || "";
export const TRAP = "check_trap";
export const BYTES = "check_bytes";
/** The module of the checks has the calls of `core.wasm` under names of its own. */
const CHECK_NAMES = { open: "check_open", close: "check_close", call: "check_call", answer: "check_answer" };

const compiled = REAL
	? await compile(readFileSync(REAL))
	: { module: null, hash: "stand-in" };
const own = REAL && WebAssembly.Module.exports(compiled.module).some((e) => e.name === "check_call");
const start = REAL
	? () => Module.start(compiled, own ? { names: CHECK_NAMES } : {})
	: () => new Module(fakeInstance());

export const startModule = start;

export function makeHost(options = {}) {
	return new Host(compiled, { start, ...options });
}

/** Makes the next call of `host` trap: before it changed anything (0) or after (1). */
export function trapNext(host, when) {
	host.via = { export: TRAP, more: [when] };
}

/** A log and writers that all started from `text`, with the steps passed on at once. */
export function makeRoom(text, writers, options) {
	const room = {
		text,
		log: makeHost(options),
		writers: writers.map(() => makeHost(options)),
		/** Every step the log took, in its order, as the bytes every writer got. */
		taken: [],
	};
	room.log.open(text, { as: "log" });
	writers.forEach((writer, i) => room.writers[i].open(text, { as: "writer", writer }));
	return room;
}

/** A writer whose own text was lost loads the log's, and sends what still waits again. */
export function loadAgain(room, writer) {
	const save = room.log.save();
	const mine = save.answered.find(([name]) => name === writer.writer)?.[1] ?? 0;
	const again = writer.reload(save.text, save.last, mine);
	if (!again.ok) throw Error(`reload failed: ${again.why}`);
	for (const step of again.send) passOn(room, writer, step);
}

/** Gives one step of `writer` to the log, and the log's answer to everybody it concerns. */
export function passOn(room, writer, step) {
	const answer = room.log.propose(step);
	if (!answer.ok) throw Error(`propose failed: ${answer.why}`);
	if (answer.answer === "accepted") {
		room.taken.push(answer.step);
		for (const other of room.writers) {
			const got = other.receive(answer.number, answer.step);
			if (got.kind === "lost") loadAgain(room, other);
			else if (!got.ok) throw Error(`receive failed: ${got.kind} ${got.why}`);
		}
	} else if (answer.answer === "refused" || answer.answer === "bad") {
		const { seq } = JSON.parse(new TextDecoder().decode(step));
		const got = writer.refused(seq, answer.why);
		if (got.kind === "lost") loadAgain(room, writer);
	} else if (answer.answer === "gap") throw Error(`the log misses steps from ${answer.want}`);
	return answer;
}

/** Passes on what an answer of a writer's call says to send. */
export function send(room, writer, answer) {
	for (const step of answer.send ?? []) passOn(room, writer, step);
	return answer;
}

export const textOf = (host) => new TextDecoder().decode(host.save().text);

/**
 * Nothing the log answered is lost and nothing else got in: a host that never trapped applies
 * the taken steps in their order and has the text of the log and of every writer.
 */
export function audit(room) {
	const auditor = makeHost();
	auditor.open(room.text, { as: "writer", writer: "auditor" });
	room.taken.forEach((step, i) => {
		const got = auditor.receive(i + 1, step);
		if (!got.ok) throw Error(`the auditor can't apply step ${i + 1}: ${got.why}`);
	});
	const want = textOf(auditor);
	const last = room.log.state().last;
	if (last !== room.taken.length) throw Error(`the log is at ${last}, ${room.taken.length} steps were taken`);
	if (textOf(room.log) !== want) throw Error("the log's text is not what its steps make");
	room.writers.forEach((writer, i) => {
		const state = writer.state();
		if (state.waiting || state.open) throw Error(`writer ${i} still waits: ${JSON.stringify(state)}`);
		if (textOf(writer) !== want) throw Error(`writer ${i} has another text than the log`);
	});
	return want;
}
