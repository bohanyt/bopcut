// The short guides an agent reads: `guides.txt` in the folder of a package. A line `== topic` starts
// a topic, and the lines up to the next one are its text. A line that starts with `{` is an
// operation that runs as it stands (the checks run every one, in the order of the topics, in one
// project). A line that starts with `#{` is an operation the checks run before the ones of its
// topic, to make what they need; an agent never reads it. The package `agent` has the topic
// `start`, which an agent gets when it names none. Its topic `more` names the topics after it, which
// are needed less often: `guide topics` lists the topics up to `more`, so it stays short.
//
// A line `[animation] ...` is read only while there is a feature package of that name, and a line
// `[no text] ...` only while there is none: what another package will do is said in one line until
// it does, so that a model does not search.
//
// Another package names its topics after its messages, as `== media.add`. The first line of its
// file, before the first topic, says in at most 60 characters what a person would want from the
// package. `guide topics` has that line for each package and not its topics, so it grows by a
// line with a package and not with every message. `guide media` lists the topics of the package,
// and then its own guide when it wrote one (`== media`). `guide media.add` answers that topic, and
// "add" too where only one package has it.
//
// What is rarely wanted has a second line there, `also: ` and at most 24 characters: such packages
// share one line at the end of `guide topics`, `Also: export (check, GIF), ...`, and their first
// line is read with `guide export`. So it has a line only for the work of every day.
//
// A message without a topic gets one from the package's README.md: the row of the table that names
// it (`rowsOf`), so that no message is without a guide. A package without the first line is told by
// the first sentence of its README.
//
// A text here is paid for by every agent that reads it, word by word: say it once, and shortly.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIRST = "agent";
/** The characters a package has in the line of what is rarely wanted. */
const MOST_ALSO = 24;
/** The topics one call answers. */
const MOST_TOPICS = 12;
/** The topics named for a word that is none. */
const MOST_NEAR = 6;
/** A topic as it is written here. */
const named = (topic) => String(topic ?? "").trim().toLowerCase().replace(/^agent\./, "");
/** Whole videos as lists to copy: the first lines of `agent` name them with what each is for. */
const LISTS = new Set(["short", "talk", "vlog", "day", "ad", "countdown", "facts", "tier", "versus", "wish", "trailer", "tale", "reply", "cast", "rating", "before", "quote", "join", "translate", "audio", "quiz", "chat", "green", "shorts", "versions", "change", "joke", "meme", "script", "photos", "beat", "velocity", "news", "steps", "screen", "reaction", "lyrics", "game", "replay", "notice", "invite", "catalog", "fix", "collage", "censor", "any", "3d"]);
/** What is asked for under another name: all of a story is in its list, and a color is most often one of words. */
const SAME_AS = new Map([["censorship", "censor"], ["bleep", "censor"], ["plate", "censor"], ["recap", "photos"], ["slideshow", "photos"], ["jedag", "beat"], ["jedug", "beat"], ["jedag jedug", "beat"], ["beats", "beat"], ["ticker", "text.ticker"], ["breaking", "news"], ["headline", "news"], ["broadcast", "news"], ["dance", "velocity"], ["comparison", "versus"], ["compare", "versus"], ["vs", "versus"], ["birthday", "wish"], ["cinematic", "trailer"], ["letterbox", "trailer"], ["greeting", "wish"], ["new year", "wish"], ["tier list", "tier"], ["tierlist", "tier"], ["grid", "collage"], ["splitscreen", "collage"], ["split-screen", "collage"], ["split screen", "collage"], ["mosaic", "collage"], ["version", "versions"], ["formats", "versions"], ["youtube", "versions"], ["instagram", "versions"], ["square", "versions"], ["teaser", "change"], ["translation", "translate"], ["language", "translate"], ["waveform", "audio"], ["merge", "join"], ["combine", "join"], ["memes", "meme"], ["funny", "meme"], ["freeze-frame", "freeze"], ["story", "script"], ["color", "text.style"], ["colour", "text.style"], ["style", "text.style"], ["font", "text.style"], ["swap", "place.swap"], ["replace", "place.swap"], ["flash", "looks.transition"], ["duplicate", "scenes.new"], ["copy", "scenes.new"], ["wide", "scenes.new"], ["slow", "speed"], ["rate", "speed"], ["length", "trim"], ["duration", "trim"], ["extend", "trim"], ["sticker", "any"], ["picture", "any"], ["image", "any"], ["overlay", "any"], ["montage", "day"], ["diary", "day"], ["routine", "day"], ["travel", "day"], ["trip", "day"], ["compilation", "day"], ["lyric", "lyrics"], ["karaoke", "lyrics"], ["chapter", "export.chapters"], ["logo", "place.align"], ["layer", "any"], ["layers", "any"], ["tutorial", "screen"], ["lesson", "vlog"], ["b-roll", "vlog"], ["repair", "fix"], ["rotate", "fix"], ["turn", "fix"], ["dark", "fix"], ["brightness", "fix"], ["noise", "sound.clean"], ["denoise", "sound.clean"], ["corner", "text.title"], ["menu", "catalog"], ["products", "catalog"], ["shop", "catalog"], ["store", "catalog"], ["prices", "catalog"], ["pricelist", "catalog"], ["product", "ad"], ["promo", "ad"], ["price", "ad"], ["top", "countdown"], ["top5", "countdown"], ["ranking", "countdown"], ["before-after", "before"], ["makeover", "before"], ["timelapse", "speed"], ["cooking", "steps"], ["recipe", "steps"], ["process", "steps"], ["quotes", "quote"], ["trivia", "quiz"], ["sport", "replay"], ["sports", "replay"], ["match", "replay"], ["invitation", "invite"], ["sale", "invite"], ["poster", "invite"], ["announcement", "notice"], ["text-only", "notice"], ["words", "notice"], ["typography", "notice"], ["info", "notice"], ["background", "scenes.background"], ["answer", "reply"], ["progress", "reply"], ["introduce", "cast"], ["intro", "cast"], ["characters", "3d"], ["character", "3d"], ["scene 3d", "3d"], ["3d scene", "3d"], ["blocky", "3d"], ["animated", "3d"], ["pros", "rating"], ["score", "versus"], ["horror", "tale"], ["storytime", "tale"], ["typewriter", "text.add"], ["goal", "replay"], ["slow-motion", "replay"], ["messages", "chat"], ["texting", "chat"], ["guess", "quiz"], ["question", "quiz"], ["motivation", "quote"], ["green-screen", "green"], ["chroma", "green"], ["edit", "change"], ["highlights", "shorts"], ["interview", "talk"], ["podcast", "talk"], ["pulse", "sound.pulse"], ["frames", "view"], ["frame", "view"], ["screenshot", "view"], ["preview", "view"], ["see", "view"], ["watch", "view"], ["show", "view"], ["transcript", "text.hear"], ["transcribe", "text.hear"], ["transcription", "text.hear"], ["whisper", "text.hear"], ["silence", "moments.tighten"], ["silences", "moments.tighten"], ["pauses", "moments.tighten"], ["pause", "moments.tighten"], ["voice", "sound.speak"], ["voiceover", "sound.speak"], ["voice-over", "sound.speak"], ["narration", "sound.speak"], ["tts", "sound.speak"], ["music", "sound.find"], ["effects", "looks.effect"], ["filter", "looks.look"], ["render", "export.video"], ["mp4", "export.video"], ["file", "export.video"], ["history", "review.versions"], ["restore", "review.versions"], ["srt", "media.words"], ["avatar", "3d"], ["selection", "read"], ["selected", "read"], ["playhead", "read"], ["transitions", "looks.transition"]]);
/** The four calls, for who asks for a guide on one. */
const CALLS = new Map([
	["read", 'read is a call, no operation (over HTTP: GET /agent/read). It answers the timeline as it is now: each track with its clips, their ids, times, place and settings. {"scene":"ID"} reads another cut than the open one. Its last lines say what the person changed, and where they are: what "here" and "this clip" mean.'],
	["do", 'do is the call that changes things (over HTTP: POST /agent/do). It takes a list: {"ops":[{"do":"split","clip":"take","at":3}]}. guide topics names the operations.'],
	["check", 'check is a call (over HTTP: GET /agent/check), and {"do":"export.check"} is the same as an operation. check looks at every cut of the project, export.check at the open one, or at a part of it.'],
	["guide", "guide is a call (over HTTP: GET /agent/guide/TOPIC). Without a topic it says where to start; guide topics names every operation."],
]);

/**
 * The topics of one file, in their order, as `[topic, text, before]`. A line before the first topic
 * comes last, under the topic "": what the package is for. After it the line `also: ...`, under "also:".
 */
export function topicsOf(text, where = "guides.txt", packages = []) {
	const out = [];
	let lines = null;
	let about;
	let also;
	for (const written of text.replaceAll("\r", "").split("\n")) {
		const only = /^\[(no )?([a-z][a-z0-9]*)\] (.*)$/.exec(written);
		if (only && packages.includes(only[2]) === Boolean(only[1])) continue;
		const line = only ? only[3] : written;
		const head = /^==\s*(\S+)\s*$/.exec(line);
		if (head) {
			lines = [];
			out.push([head[1].toLowerCase(), lines]);
		} else if (lines) lines.push(line);
		else if (line.trim()) {
			// Before the first topic: what the package is for, and in a few words when it is rarely wanted.
			const hint = /^also:\s*(.+?)\s*$/.exec(line)?.[1];
			if (hint && about !== undefined && also === undefined) {
				if (hint.length > MOST_ALSO) throw Error(`${where}: "${hint}" is longer than ${MOST_ALSO} characters`);
				also = hint;
				continue;
			}
			if (about !== undefined) throw Error(`${where}: "${line}" stands before the first topic (a line "== topic")`);
			about = line.trim();
		}
	}
	return out.map(([topic, kept]) => [
		topic,
		kept
			.filter((line) => !line.startsWith("#{"))
			.join("\n")
			.trim(),
		kept.filter((line) => line.startsWith("#{")).map((line) => JSON.parse(line.slice(1))),
	]).concat(about ? [["", about, []]] : [], also ? [["also:", also, []]] : []);
}

/** What a package is for, in a line of at most `most` characters: the first sentence, cut at a word. */
export function aboutOf(text, most = 60) {
	const all = plain(text).replace(/\s+/g, " ");
	const end = all.search(/\.(\s|$)/);
	let said = end < 0 ? all : all.slice(0, end);
	if (said.length > most) {
		said = said.slice(0, most + 1);
		const comma = said.lastIndexOf(", ");
		said = said.slice(0, comma > most / 2 ? comma : said.lastIndexOf(" "));
	}
	return `${said.replace(/[\s,;:.]+$/, "")}.`;
}

/** A README's text for an agent: a name in code marks gets quotes, other code stands as it is. */
const plain = (text) => text.trim().replace(/`([^`]*)`/g, (_, code) => (/^[\w.-]+$/.test(code) ? `"${code}"` : code));
const closed = (text) => (/[.!?:]$/.test(text) ? text : `${text}.`);

/**
 * The messages of the package `name` that its README lists in a table, as `[topic, text]`. A row
 * is "| `name.message` | fields | what it does |", or "| `name.message` | what to send |" in a table
 * of two columns; a row that names several messages is the text of each. A paragraph that starts with a word in bold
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
		const named = (cells[1] ?? "").split(/,\s*/).map((one) => /^`([a-z][a-z0-9]*\.\w+)`$/.exec(one)?.[1]);
		if (cells.length < 4 || !cells[2] || named.some((topic) => !topic?.startsWith(`${name}.`))) continue;
		const fields = plain(cells[2]);
		const row = cells.length < 5 ? closed(fields) : [closed(plain(cells[3])), fields && `Fields: ${closed(fields)}`].filter(Boolean).join(" ");
		const more = words.filter(([word]) => new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(fields.toLowerCase())).map(([, text]) => text);
		for (const topic of named) out.set(topic, [...(out.get(topic) ?? []), row, ...more.filter((text) => !(out.get(topic) ?? []).includes(text))]);
	}
	return [...out].map(([topic, texts]) => [topic, texts.join("\n")]);
}

export class Guides {
	/** Topic to text, in the order they are listed. */
	topics = new Map();
	/** Topic to the operations the checks run before its own. */
	#before = new Map();
	/** A package to what a person would want from it, in a line. */
	about = new Map();
	/** A package that is rarely wanted to what it is for, in a few words. */
	also = new Map();
	/** A package to its own guide: the topic of its file that has the package's name. */
	#own = new Map();
	/** The topics of one file. `pack` is the package it belongs to, when that is not the agents' own. */
	add(text, where, packages = [], pack = "") {
		for (const [topic, body, before] of topicsOf(text, where, packages)) {
			if (topic === "also:") {
				if (pack) this.also.set(pack, body);
				continue;
			}
			if (topic === "" || (pack && topic === pack)) {
				if (pack && topic === "") this.about.set(pack, aboutOf(body));
				else if (pack) this.#own.set(pack, body);
				continue;
			}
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

	/** The packages that have topics or say what they are for, in their order. */
	get packages() {
		const out = [...this.about.keys()];
		for (const name of this.names) {
			const pack = name.includes(".") ? name.slice(0, name.indexOf(".")) : "";
			if (pack && !out.includes(pack)) out.push(pack);
		}
		return out;
	}

	/** The agents' own topics. */
	get own() {
		return this.names.filter((name) => !name.includes("."));
	}

	/** The agents' topics that `topics` lists: those up to `more`, which names the others. */
	get first() {
		const own = this.own;
		const more = own.indexOf("more");
		return more < 0 ? own : own.slice(0, more + 1);
	}

	/** The topics in one line, for a refusal: the agents' own, and the packages by name. */
	get listed() {
		const packs = this.packages;
		return `${this.own.join(", ")}.${packs.length ? ` Packages: ${packs.join(", ")} (guide with one's name lists what it has).` : ""}`;
	}

	/** What a package has: what it is for, its topics, and its own guide when it wrote one. */
	#pack(pack) {
		// What only the page sends is no use to an agent.
		const has = this.names.filter((one) => one.startsWith(`${pack}.`) && !/\.(panel|press|typed|drop)$/.test(one));
		const about = this.about.get(pack);
		return [
			about && `${pack}: ${about}`,
			has.length && `${pack} has: ${has.map((one) => one.slice(pack.length + 1)).join(", ")}. ${has.length > 1 ? `Several: guide ${has[0]},${has[1]}` : `Ask for one as ${has[0]}`}.`,
			this.#own.get(pack),
		]
			.filter(Boolean)
			.join("\n");
	}

	/** `{ ok, text }` for a topic, or for several with commas; without one, where to start. `topics` are the topics and the packages there are: in the first text a model takes them for a list of what to read. */
	get(topic) {
		const several = Array.isArray(topic) ? topic : String(topic ?? "").split(",");
		const asked = [...new Set(several.map(named).filter(Boolean))].slice(0, MOST_TOPICS);
		if (asked.length < 2) return this.#one(asked[0]);
		// Two names of one topic are one, as "zoom" and "animation.zoom".
		const got = new Map();
		for (const name of asked) {
			const one = this.#one(name);
			got.set(one.topic ?? name, one.text ?? one.why);
		}
		return { ok: true, topic: [...got.keys()].join(","), text: [...got].map(([name, text]) => `== ${name}\n${text}`).join("\n") };
	}

	/** The topics that have a word: in their name first, then those that say it most, as a field of an operation above all. */
	#near(word) {
		const stem = word.length > 4 ? word.replace(/s$/, "") : word;
		if (!/^[a-z]{3,}$/.test(stem)) return [];
		const said = new RegExp(`\\b${stem}`, "gi");
		const times = ([name, text]) => (said.test(name) ? 100 : 0) + 3 * (text.split(`"${stem}":`).length - 1) + (text.match(said)?.length ?? 0);
		return [...this.topics]
			.filter(([name]) => name !== "start" && !LISTS.has(name) && !/\.(panel|press|typed|drop)$/.test(name))
			.map((one) => [one[0], times(one)])
			.filter(([, count]) => count > 0)
			.sort((a, b) => b[1] - a[1])
			.slice(0, MOST_NEAR)
			.map(([name]) => name);
	}

	#one(topic) {
		const name = named(topic);
		if (!name || name === "start") return { ok: true, text: this.topics.get("start") ?? "" };
		if (SAME_AS.has(name) && (this.topics.has(SAME_AS.get(name)) || CALLS.has(SAME_AS.get(name)))) return this.#one(SAME_AS.get(name));
		if (CALLS.has(name) && !this.topics.has(name)) return { ok: true, topic: name, text: [CALLS.get(name), name === "check" && this.topics.get("export.check")].filter(Boolean).join("\n") };
		if (name === "topics") {
			const packs = this.packages.filter((pack) => !this.also.has(pack)).map((pack) => `${pack}: ${this.about.get(pack) ?? "more operations."}`);
			const rare = this.packages.filter((pack) => this.also.has(pack)).map((pack) => `${pack} (${this.also.get(pack)})`);
			if (rare.length) packs.push(`Also: ${rare.join(", ")}.`);
			const more = packs.length ? `\n${packs.join("\n")}\nguide NAME lists what one has.` : "";
			return { ok: true, topic: name, text: `Topics: ${this.first.filter((topic) => !LISTS.has(topic)).join(", ")}${this.own.includes("speed") ? " (speed, freeze, groups)" : ""}.${more}`.trim() };
		}
		const pack = name.includes(".") ? name.slice(0, name.indexOf(".")) : name;
		const packed = this.packages.includes(pack);
		// A package's topic by its last part, where only one has it: "zoom" for "animation.zoom".
		const ends = this.names.filter((one) => one.endsWith(`.${name.replace(/^\./, "")}`));
		const found = this.topics.has(name) ? name : ends.length === 1 && !(packed && name === pack) ? ends[0] : null;
		// A name that is a topic of the agents and a package too answers both.
		if (found && !(packed && name === pack)) return { ok: true, topic: found, text: this.topics.get(found) };
		if (packed) return { ok: true, topic: pack, text: [found && this.topics.get(found), name !== pack && `There is no "${name}".`, this.#pack(pack)].filter(Boolean).join("\n") };
		// A message of the agents' own asked for with a point, as "split.at".
		if (name !== pack && this.topics.has(pack)) return { ok: true, topic: pack, text: this.topics.get(pack) };
		const near = this.#near(name);
		return { ok: false, why: `There is no guide "${name}". ${near.length ? `Maybe one of these has it: ${near.join(", ")}. guide topics names all.` : `The topics are: ${this.listed}`}` };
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
	// The editor that people get has no `.blood` files: there the guides say which packages it is made of.
	const features = packages.filter((name) => existsSync(`${at}/${name}/messages.blood`) || existsSync(`${at}/${name}/guides.txt`));
	for (const name of packages) {
		const file = `${at}/${name}/guides.txt`;
		const pack = name === FIRST ? "" : name;
		if (existsSync(file)) guides.add(readFileSync(file, "utf8"), `${name}/guides.txt`, features, pack);
		// A message its package wrote no topic for is explained by its row in the README, and a
		// package that does not say what it is for by the README's first sentence.
		const readme = `${at}/${name}/README.md`;
		if (pack && features.includes(name) && existsSync(readme)) {
			const text = readFileSync(readme, "utf8");
			for (const [topic, row] of rowsOf(text, name)) if (!guides.topics.has(topic)) guides.add(`== ${topic}\n${row}`, `${name}/README.md`);
			const first = text.replaceAll("\r", "").split("\n").find((line) => line.trim() && !line.startsWith("#"));
			if (first && !guides.about.has(name) && guides.packages.includes(name)) guides.about.set(name, aboutOf(first));
		}
	}
	return guides;
}
