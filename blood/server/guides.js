// The short guides an agent reads: `guides.txt` in the folder of a package. A line `== topic` starts
// a topic, and the lines up to the next one are its text. A line that starts with `{` is an
// operation that runs as it stands (the checks run every one, in the order of the topics, in one
// project). A line that starts with `#{` is an operation the checks run before the ones of its
// topic, to make what they need; an agent never reads it. The package `agent` has the topic
// `start`, which an agent gets when it names none.
//
// A line `[animation] ...` is read only while there is a feature package of that name, and a line
// `[no text] ...` only while there is none: what another package will do is said in one line until
// it does, so that a model does not search.
//
// A feature package without such a file that has a message `kinds` explains itself: its name is
// a topic, and the text is what `NAME.kinds` says (agents.js asks the module for it).
//
// A text here is paid for by every agent that reads it, word by word: say it once, and shortly.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIRST = "agent";

/** The topics of one file, in their order, as `[topic, text]`. */
export function topicsOf(text, where = "guides.txt", packages = []) {
	const out = [];
	let lines = null;
	for (const written of text.replaceAll("\r", "").split("\n")) {
		const only = /^\[(no )?([a-z][a-z0-9]*)\] (.*)$/.exec(written);
		if (only && packages.includes(only[2]) === Boolean(only[1])) continue;
		const line = only ? only[3] : written;
		const head = /^==\s*(\S+)\s*$/.exec(line);
		if (head) {
			lines = [];
			out.push([head[1].toLowerCase(), lines]);
		} else if (lines) lines.push(line);
		else if (line.trim()) throw Error(`${where}: "${line}" stands before the first topic (a line "== topic")`);
	}
	return out.map(([topic, kept]) => [
		topic,
		kept
			.filter((line) => !line.startsWith("#{"))
			.join("\n")
			.trim(),
		kept.filter((line) => line.startsWith("#{")).map((line) => JSON.parse(line.slice(1))),
	]);
}

export class Guides {
	/** Topic to text, in the order they are listed. */
	topics = new Map();
	/** Topic to the operations the checks run before its own. */
	#before = new Map();
	/** The feature packages that explain themselves with their message `kinds`. */
	packages = [];

	add(text, where, packages = []) {
		for (const [topic, body, before] of topicsOf(text, where, packages)) {
			if (this.topics.has(topic)) throw Error(`${where}: the topic "${topic}" is there already`);
			this.topics.set(topic, body);
			this.#before.set(topic, before);
		}
		return this;
	}

	/** What the checks run before the operations a topic shows. */
	before(topic) {
		return this.#before.get(topic) ?? [];
	}

	get names() {
		return [...this.topics.keys()].filter((topic) => topic !== "start");
	}

	/** The topics that show an operation: the names of the operations. */
	get operations() {
		return this.names.filter((topic) => this.examples(topic).length);
	}

	/** The operations a topic shows, as objects. */
	examples(topic) {
		return (this.topics.get(topic) ?? "")
			.split("\n")
			.filter((line) => line.startsWith("{"))
			.map((line) => JSON.parse(line));
	}

	/** `{ ok, text }` for a topic; without one, where to start and the topics there are. */
	get(topic) {
		const name = String(topic ?? "").trim().toLowerCase().replace(/^agent\./, "");
		const all = [...this.names, ...this.packages];
		if (!name || name === "start") return { ok: true, text: `${this.topics.get("start") ?? ""}\nTopics: ${all.join(", ")}.`.trim() };
		const text = this.topics.get(name);
		if (text) return { ok: true, topic: name, text };
		// The module says it: see agents.js.
		if (this.packages.includes(name)) return { ok: true, topic: name, package: name };
		return { ok: false, why: `There is no guide "${name}". The topics are: ${all.join(", ")}.` };
	}
}

/** The guides of every package in `folder` (the folder this one is in), the agent's own first. */
export function loadGuides(folder = fileURLToPath(new URL("../", import.meta.url))) {
	const at = folder.replace(/[\\/]+$/, "");
	const guides = new Guides();
	const packages = readdirSync(at, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort((a, b) => (b === FIRST) - (a === FIRST) || a.localeCompare(b));
	const features = packages.filter((name) => existsSync(`${at}/${name}/messages.blood`));
	for (const name of packages) {
		const file = `${at}/${name}/guides.txt`;
		const messages = `${at}/${name}/messages.blood`;
		if (existsSync(file)) guides.add(readFileSync(file, "utf8"), `${name}/guides.txt`, features);
		else if (existsSync(messages) && /^\s*"kinds" => /m.test(readFileSync(messages, "utf8"))) guides.packages.push(name);
	}
	return guides;
}
