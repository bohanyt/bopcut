// How long each message takes on a project of 3,000 clips, in the module and, with a second file, native:
//   CORE_WASM=core.wasm node check/speed/run.mjs [OUT.json] [CALLS]
// Each message is sent as in a round of `check/random` that took it: the same project, with many more clips after
// what it is about. Milliseconds of the best of five. CALLS becomes the bytes of all calls, for `replay.c`.
import { closeSync, openSync, writeFileSync, writeSync } from "node:fs";
import { makeHost, startModule } from "../../web/host/tests/setup.mjs";
import { messages } from "../random/writer.mjs";
import { long } from "./project.mjs";

const TIMES = 5;
const [out, callsAt] = process.argv.slice(2);
const calls = callsAt ? openSync(callsAt, "w") : 0;

/** The next calls are for `mark`: -1 only leads up to it, and a number is the message that is timed. */
let mark = -1;
const START = -2;
function note(number, bytes) {
	if (!calls) return;
	const head = new DataView(new ArrayBuffer(8));
	head.setInt32(0, number, true);
	head.setUint32(4, bytes.length, true);
	writeSync(calls, new Uint8Array(head.buffer));
	writeSync(calls, bytes);
}

let spent = 0;
const watched = () => {
	const module = startModule();
	const call = module.call.bind(module);
	module.call = (bytes, ...more) => {
		note(mark, bytes);
		const from = performance.now();
		const answer = call(bytes, ...more);
		spent += performance.now() - from;
		return answer;
	};
	return module;
};

const rows = [];
for (const [number, { name, case: found }] of messages.entries()) {
	if (!found) {
		rows.push({ name, why: "no message was taken" });
		continue;
	}
	mark = -1;
	note(START, new Uint8Array());
	const host = makeHost({ start: watched });
	const text = long(found.text);
	const opened = host.open(text, { as: "writer", writer: "one" });
	if (!opened.ok) throw Error(`${name}: ${opened.why}`);
	const last = found.sent.at(-1);
	// The whole text of a version goes with it: here that of the long one.
	const send = ([to, fields, body]) => host.message(to, fields, body === found.text ? text : body);
	for (const one of found.sent.slice(0, -1)) send(one);
	const all = [];
	let said;
	for (let i = 0; i < TIMES; i += 1) {
		mark = number;
		spent = 0;
		said = send(last);
		all.push(spent);
		mark = -1;
		if (!said.ok) break;
		if (said.send?.length) host.undo("strict");
	}
	rows.push({ name, ms: Math.min(...all), step: Boolean(said.send?.length), bytes: (said.send ?? []).reduce((n, s) => n + s.length, 0), ...(said.ok ? {} : { why: said.why }) });
	host.dispose();
}
if (calls) closeSync(calls);
if (out) writeFileSync(out, JSON.stringify(rows));
const slow = rows.filter((r) => r.ms !== undefined).sort((a, b) => b.ms - a.ms);
for (const { name, ms, bytes, why } of slow) console.log(`${ms.toFixed(1).padStart(8)} ms  ${name}${bytes ? `  ${bytes} bytes` : ""}${why ? `  REFUSED: ${why}` : ""}`);
for (const { name, why, ms } of rows) if (ms === undefined) console.log(`       -     ${name}  ${why}`);
