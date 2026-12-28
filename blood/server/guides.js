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
// Another package names its topics after its messages, as `== media.add`. The first guide lists
// them by package ("media: list, add"), and `guide` takes "media.add" as well as "add" where
// only one package has it. A message without a topic gets one from the package's README.md: the
// row of the table that names it (`rowsOf`), so that no message is without a guide. The name of a
// package alone answers what the package has.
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

/** A README's text for an agent: a name in code marks gets quotes, other code stands as it is. */
const plain = (text) => text.trim().replace(/`([^`]*)`/g, (_, code) => (/^[\w.-]+$/.test(code) ? `"${code}"` : code));
const closed = (text) => (/[.!?:]$/.test(text) ? text : `${text}.`);

/**
 * The messages of the package `name` that its README lists in a table, as `[topic, text]`. A row
 * is "| `name.message` | fields | what it does |". A paragraph that starts with a word in bold
 * ("**A look** is any of ...") explains that word: its first sentence follows the rows whose
 * fields use the word.
 */
export function rowsOf(readme, name) {
	const lines = readme.replaceAll("\r", "").split("\n");
	const words = [];
	for (const line of lines) {
		const said = /^\*\*([^*]+)\*\*\s+(.+)$/.exec(line);
		if (!said) continue;
		const end = said[2].search(/\.(\s|$)/);
		words.push([said[1].toLowerCase(), plain(`${said[1]} ${end < 0 ? said[2] : said[2].slice(0, end + 1)}`)]);
	}
	const out = new Map();
	for (const line of lines) {
		const cells = line.split("|").map((cell) => cell.trim());
		const topic = /^`([a-z][a-z0-9]*\.\w+)`$/.exec(cells[1] ?? "")?.[1];
		if (cells.length < 5 || !topic?.startsWith(`${name}.`)) continue;
		const fields = plain(cells[2]);
		const row = [closed(plain(cells[3])), fields && `Fields: ${closed(fields)}`].filter(Boolean).join(" ");
		const more = words.filter(([word]) => new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(fields.toLowerCase())).map(([, text]) => text);
		out.set(topic, [...(out.get(topic) ?? []), row, ...more.filter((text) => !(out.get(topic) ?? []).includes(text))]);
	}
	return [...out].map(([topic, texts]) => [topic, texts.join("\n")]);
}

export class Guides {
	/** Topic to text, in the order they are listed. */
	topics = new Map();
	/** Topic to the operations the checks run before its own. */
	#before = new Map();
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

	/**
	 * The topics in one line: the agents' own, then those of each other package under its name, so
	 * that the name is paid for once: "short, new. media: list, add."
	 */
	get listed() {
		const own = this.names.filter((name) => !name.includes("."));
		const packs = new Map();
		for (const name of this.names.filter((one) => one.includes("."))) {
			const at = name.indexOf(".");
			packs.set(name.slice(0, at), [...(packs.get(name.slice(0, at)) ?? []), name.slice(at + 1)]);
		}
		const more = [...packs].map(([pack, topics]) => ` ${pack}: ${topics.join(", ")}.`).join("");
		return `${own.join(", ")}.${more}${more ? " Ask for one of a package as media.add." : ""}`;
	}

	/** `{ ok, text }` for a topic; without one, where to start and the topics there are. */
	get(topic) {
		const name = String(topic ?? "").trim().toLowerCase().replace(/^agent\./, "");
		if (!name || name === "start") return { ok: true, text: `${this.topics.get("start") ?? ""}\nTopics: ${this.listed}`.trim() };
		// A package's topic by its last part, where only one has it: "zoom" for "animation.zoom".
		const ends = this.names.filter((one) => one.endsWith(`.${name.replace(/^\./, "")}`));
		const found = this.topics.has(name) ? name : ends.length === 1 ? ends[0] : null;
		if (found) return { ok: true, topic: found, text: this.topics.get(found) };
		// The name of a package, or a message of it that has no guide: what the package has.
		const pack = name.includes(".") ? name.slice(0, name.indexOf(".")) : name;
		const has = this.names.filter((one) => one.startsWith(`${pack}.`));
		if (has.length) return { ok: true, topic: pack, text: `${name === pack ? "" : `There is no "${name}". `}${pack} has: ${has.map((one) => one.slice(pack.length + 1)).join(", ")}. Ask for one as ${has[0]}.` };
		if (name !== pack && this.topics.has(pack)) return { ok: true, topic: pack, text: this.topics.get(pack) };
		return { ok: false, why: `There is no guide "${name}". The topics are: ${this.listed}` };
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
		if (existsSync(file)) guides.add(readFileSync(file, "utf8"), `${name}/guides.txt`, features);
		// A message its package wrote no topic for is explained by its row in the README.
		const readme = `${at}/${name}/README.md`;
		if (name !== FIRST && features.includes(name) && existsSync(readme)) {
			for (const [topic, text] of rowsOf(readFileSync(readme, "utf8"), name)) if (!guides.topics.has(topic)) guides.add(`== ${topic}\n${text}`, `${name}/README.md`);
		}
	}
	return guides;
}
