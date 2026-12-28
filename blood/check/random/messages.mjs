// What messages there are and what they may hold, read from what the packages write for people and agents: the
// tables of their README.md, `guides.txt`, and the lines their `kinds` answers. So a new package is sent here
// without a word in this folder.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { features } from "../features.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8").replaceAll("\r", "") : "");

/** Every JSON object that begins in `text`, with what stands before it. */
export function* objectsIn(text) {
	for (let at = text.indexOf("{"); at >= 0; at = text.indexOf("{", at + 1)) {
		let depth = 0;
		let quoted = false;
		for (let end = at; end < text.length && text[end] !== "\n"; end += 1) {
			if (text[end] === "\\" && quoted) end += 1;
			else if (text[end] === '"') quoted = !quoted;
			else if (!quoted && text[end] === "{") depth += 1;
			else if (!quoted && text[end] === "}" && --depth === 0) {
				try {
					yield [JSON.parse(text.slice(at, end + 1)), text.slice(Math.max(0, at - 60), at)];
					at = end;
				} catch {}
				break;
			}
		}
	}
}

/** The fields a cell names, each with the words that stand for it in brackets: `kind` (`video`, `image`). */
function fieldsIn(cell) {
	const out = new Map();
	const words = /`([^`]+)`(\s*\(([^()]*)\))?/g;
	for (const [, code, , inside] of cell.matchAll(words)) {
		const pair = /^"(\w+)":(.+)$/.exec(code);
		const name = pair ? pair[1] : code;
		if (!/^[a-zA-Z]\w*$/.test(name)) continue;
		const known = out.get(name) ?? [];
		if (pair) {
			try {
				known.push(JSON.parse(pair[2]));
			} catch {}
		}
		for (const [, word] of (inside ?? "").matchAll(/`([\w-]+)`/g)) known.push(word);
		out.set(name, known);
	}
	return out;
}

/**
 * What a refusal says to send: whole messages, and single fields as `"note":"n1"`. A field that has no meaning
 * comes with no value.
 */
export function toldIn(why) {
	const out = Object.assign({}, ...[...objectsIn(why)].filter(([sample, before]) => !otherIn(sample, before)).map(([sample]) => sample));
	for (const [, name, value] of why.matchAll(/"(\w+)":("[^"]*"|\[[^{}]*\]|-?[\d.]+|true|false)/g))
		try {
			out[name] ??= JSON.parse(value);
		} catch {}
	const words = /"(\w+)" is one of: ([^.]+)\./.exec(why);
	if (words) out[words[1]] = words[2].split(/, (?:or )?| or /)[0];
	delete out.do;
	return out;
}

/** The other message a sample is for: "Send animation.keys first, as {…}". */
const otherIn = (sample, before) => sample.do ?? /(\w+\.\w+)[^.]*$/.exec(before)?.[1];

/** The message that a refusal says to send first, or null. */
export function firstIn(why) {
	for (const [sample, before] of objectsIn(why)) {
		const { do: _do, ...fields } = sample;
		if (otherIn(sample, before)) return { name: otherIn(sample, before), fields };
	}
	const bare = /[Ss]end (\w+\.\w+)/.exec(why);
	return bare ? { name: bare[1], fields: {} } : null;
}

/** `[{ name, fields, samples }]`: the values that were seen for each field, and whole messages. */
export function learn(ask) {
	const all = new Map();
	const entry = (name) => {
		if (!all.has(name)) all.set(name, { name, fields: new Map(), samples: [] });
		return all.get(name);
	};
	const see = (one, field, values) => one.fields.set(field, [...(one.fields.get(field) ?? []), ...values]);
	for (const pack of features()) {
		if (pack === "example") continue;
		const readme = read(`${pack}/README.md`);
		const named = new RegExp(`\`(${pack}\\.\\w+)\``, "g");
		let isList = false;
		for (const [i, line] of readme.split("\n").entries()) {
			if (!line.startsWith("|")) {
				isList = false;
				continue;
			}
			// Only the tables that list messages: another one can name what is still to come.
			if (readme.split("\n")[i + 1]?.startsWith("|--")) isList = /^\| *(Message|Operation)/.test(line);
			if (!isList) continue;
			const [, first, ...rest] = line.split(/(?<!\\)\|/);
			for (const [, name] of first.matchAll(named))
				for (const [field, words] of fieldsIn(rest[0] ?? "")) see(entry(name), field, words);
			for (const [, name] of first.matchAll(named)) entry(name);
		}
		const texts = [readme, read(`${pack}/guides.txt`), ask(`${pack}.kinds`)];
		for (const text of texts)
			for (const [sample, before] of objectsIn(text)) {
				const { do: full, ...fields } = sample;
				const short = /([a-z_]+) $/.exec(before)?.[1];
				const name = typeof full === "string" ? full : `${pack}.${short}`;
				if (!all.has(name)) continue;
				all.get(name).samples.push(fields);
				for (const [field, value] of Object.entries(fields)) see(all.get(name), field, [value]);
			}
	}
	return [...all.values()];
}
