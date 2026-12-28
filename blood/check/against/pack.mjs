// The recorded projects of a script take little room: the first one whole, and of each later one only what changed.
//   node pack.mjs FROM TO      packs the files of old.mjs for blood/check/against/samples

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** What turns `a` into `b`: `[path, value]` for each place, without a value where something is gone. */
function changes(a, b, path = [], found = []) {
	if (JSON.stringify(a) === JSON.stringify(b)) return found;
	const both = [a, b].every((x) => x && typeof x === "object");
	if (!both || Array.isArray(a) !== Array.isArray(b)) {
		found.push(b === undefined ? [path] : [path, b]);
		return found;
	}
	if (Array.isArray(a)) {
		// What is new at the end of a list is put there, and a list that is shorter is cut off.
		for (let i = 0; i < b.length; i++) changes(a[i], b[i], [...path, i], found);
		if (b.length < a.length) found.push([[...path, "length"], b.length]);
		return found;
	}
	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) changes(a[key], b[key], [...path, key], found);
	return found;
}

function changed(a, list) {
	const root = { all: structuredClone(a) };
	for (const [path, ...value] of list) {
		const way = ["all", ...path];
		const last = way.pop();
		const at = way.reduce((x, key) => x[key], root);
		if (value.length) at[last] = structuredClone(value[0]);
		else delete at[last];
	}
	return root.all;
}

export function pack({ states, ...more }) {
	return { ...more, first: states[0], then: states.slice(1).map((state, i) => changes(states[i], state)) };
}

/** The recorded script as old.mjs wrote it, whether it is packed or not. */
export function unpack(kept) {
	if (kept.states) return kept;
	const states = [kept.first];
	for (const list of kept.then) states.push(changed(states.at(-1), list));
	return { ...kept, states };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [from, to] = process.argv.slice(2);
	mkdirSync(to, { recursive: true });
	for (const name of readdirSync(from).filter((n) => n.endsWith(".json"))) {
		const whole = JSON.parse(readFileSync(join(from, name), "utf8"));
		const packed = pack(whole);
		if (JSON.stringify(unpack(packed).states.map(sorted)) !== JSON.stringify(whole.states.map(sorted))) throw Error(`${name} does not come out as it went in`);
		writeFileSync(join(to, name), `${JSON.stringify(packed)}\n`);
	}
}

/** With the names in their order, as that does not count. */
function sorted(x) {
	if (Array.isArray(x)) return x.map(sorted);
	return x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, sorted(x[key])])) : x;
}
