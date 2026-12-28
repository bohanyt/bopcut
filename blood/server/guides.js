// The short guides an agent reads: `guides.txt` in the folder of a package. A line `== topic` starts
// a topic, and the lines up to the next one are its text. A line that starts with `{` is an
// operation that runs as it stands (the checks run every one, in the order of the topics, in one
// project). A line that starts with `#{` is an operation the checks run before the ones of its
// topic, to make what they need; an agent never reads it. The package `agent` has the topic
// `start`, which an agent gets when it names none.
//
// A text here is paid for by every agent that reads it, word by word: say it once, and shortly.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIRST = "agent";

/** The topics of one file, in their order, as `[topic, text]`. */
export function topicsOf(text, where = "guides.txt") {
	const out = [];
	let lines = null;
	for (const line of text.replaceAll("\r", "").split("\n")) {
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

	add(text, where) {
		for (const [topic, body, before] of topicsOf(text, where)) {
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
		if (!name || name === "start") return { ok: true, text: `${this.topics.get("start") ?? ""}\nTopics: ${this.names.join(", ")}.`.trim() };
		const text = this.topics.get(name);
		if (text) return { ok: true, topic: name, text };
		return { ok: false, why: `There is no guide "${name}". The topics are: ${this.names.join(", ")}.` };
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
	for (const name of packages) {
		const file = `${at}/${name}/guides.txt`;
		if (existsSync(file)) guides.add(readFileSync(file, "utf8"), `${name}/guides.txt`);
	}
	return guides;
}
