// Writes down which fields each operation reads, so that the server can say so when one is sent that nobody reads:
//   node blood/check/fields.mjs [--check]
//
// It follows `ask`, the message, from `call` of every feature package through the functions that get it. Where a
// function reads a field whose name it works out, every word it holds counts: too long a list says too little, and a
// short one would refuse what works. An operation that looks at all fields itself is left out.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const list = path.join(root, "server", "fields.js");
const WORD = /^[a-z_]\w*$/;
/** Not the names of settings: what every message has, or the server puts in. */
const EVERYWHERE = ["scene", "over", "person"];

/** The text up to where the bracket at `from` closes, without it. Strings are passed over. */
function inside(text, from) {
	const close = { "(": ")", "{": "}", "[": "]" }[text[from]];
	let depth = 0;
	for (let i = from; i < text.length; i++) {
		const c = text[i];
		if (c === '"') i = endOfString(text, i);
		else if (c === "/" && text[i + 1] === "/") i = text.indexOf("\n", i);
		else if ("({[".includes(c)) depth++;
		else if (")}]".includes(c) && --depth === 0) return c === close ? text.slice(from + 1, i) : "";
	}
	return "";
}
function endOfString(text, from) {
	for (let i = from + 1; i < text.length; i++) {
		if (text[i] === "\\") i++;
		else if (text[i] === "$" && text[i + 1] === "{") i += inside(text, i + 1).length + 2;
		else if (text[i] === '"') return i;
	}
	return text.length;
}
/** The arguments of a call, each as its text. */
function split(text) {
	const out = [];
	let [depth, from] = [0, 0];
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === '"') i = endOfString(text, i);
		else if ("({[".includes(c)) depth++;
		else if (")}]".includes(c)) depth--;
		else if (c === "," && depth === 0) {
			out.push(text.slice(from, i).trim());
			from = i + 1;
		}
	}
	if (text.slice(from).trim()) out.push(text.slice(from).trim());
	return out;
}
/** The words in the strings of a piece of code, also those of a string with several. "${side}Seconds" gives "*Seconds". */
function words(code) {
	const out = [];
	for (let i = 0; i < code.length; i++) {
		if (code[i] !== '"') continue;
		const end = endOfString(code, i);
		const parts = code
			.slice(i + 1, end)
			.replace(/^\$\{\w+\}(?=[A-Z]\w*$)/, "*")
			.split(" ");
		if (parts.every((one) => WORD.test(one) || /^\*\w+$|^\$\{[A-Z_]+\}$/.test(one))) out.push(...parts.filter((one) => !one.startsWith("$")));
		i = end;
	}
	return out;
}

const packages = new Map();
for (const file of fs.readdirSync(root, { recursive: true })) {
	const [name, base, more] = file.split(/[\\/]/);
	if (!base?.endsWith(".blood") || more || base.endsWith("_tests.blood")) continue;
	const text = fs.readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n").replace(/^\s*\/\/.*$/gm, "");
	const own = packages.get(name) ?? { functions: new Map(), constants: new Map() };
	packages.set(name, own);
	for (const found of text.matchAll(/^(?:pub |priv )?fn ([\w.]+)\(/gm)) {
		const at = found.index + found[0].length - 1;
		const given = inside(text, at);
		const params = split(given).map((one) => /^(?:mut |move )?(\w+)\s*:\s*(.+)$/s.exec(one)?.slice(1) ?? ["", ""]);
		const rest = at + given.length + 2;
		// The body begins at the first brace that is not part of what the function fails with.
		const line = text.indexOf("\n", rest);
		const head = text.slice(rest, line < 0 ? text.length : line);
		const open = /fails \{[^}]*\}\s*\{/.exec(head) ? rest + /fails \{[^}]*\}\s*\{/.exec(head)[0].length + head.search(/fails \{/) - 1 : rest + head.indexOf("{");
		own.functions.set(found[1], { params, body: inside(text, open) });
	}
	for (const found of text.matchAll(/^(?:pub |priv )?(?:const|let) (\w+)\b[^=\n]*=\s*(.*)$/gm)) {
		const at = found.index + found[0].length - found[2].length;
		own.constants.set(found[1], text[at] === "[" ? inside(text, at) : found[2]);
	}
}

const done = new Map();
/** What this code reads of the message called `ask`: names, `open` when it goes through all of them, `wraps` when the name comes from who calls it. */
function reads(space, code, ask, texts = []) {
	const out = { names: new Set(), open: new RegExp(`\\b${ask}\\.(fields|entries)\\(`).test(code), wraps: false };
	const add = (more) => {
		for (const one of more.names) out.names.add(one);
		out.open ||= more.open;
	};
	let worked = false;
	for (const found of code.matchAll(new RegExp(`\\b${ask}\\.get\\(`, "g"))) {
		const what = inside(code, found.index + found[0].length - 1).trim();
		if (what.startsWith('"')) for (const one of words(what)) out.names.add(one);
		else if (texts.includes(what)) out.wraps = true;
		else worked = true;
	}
	for (const found of code.matchAll(/\b(?:(\w+)\.)?(\w+)\(/g)) {
		const args = split(inside(code, found.index + found[0].length - 1));
		const at = args.indexOf(ask);
		if (at < 0) continue;
		const other = found[1] && packages.has(found[1]) ? found[1] : found[1] ? null : space;
		const called = other && packages.get(other).functions.get(found[2]);
		if (!called) continue;
		const [name, type] = called.params[at] ?? [];
		if (!type?.includes("DocNode")) continue;
		const within = of(other, found[2], name);
		// One that looks at the names itself says what it doesn't know.
		add(within);
		for (const [i, arg] of args.entries()) {
			if (i === at) continue;
			for (const one of words(arg)) out.names.add(one);
			if (!within.wraps || !/^(?:view )?str$/.test(called.params[i]?.[1] ?? "") || arg.startsWith('"')) continue;
			if (texts.includes(arg)) out.wraps = true;
			else worked = true;
		}
	}
	if (worked) {
		for (const one of words(code)) out.names.add(one);
		for (const [name] of code.matchAll(/\b[A-Z][A-Z_]+\b/g)) for (const one of words(packages.get(space).constants.get(name) ?? "")) out.names.add(one);
	}
	return out;
}
function of(space, name, ask) {
	const key = `${space}.${name}(${ask})`;
	if (done.has(key)) return done.get(key);
	done.set(key, { names: new Set(), open: false, wraps: false });
	const { params, body } = packages.get(space).functions.get(name);
	const found = reads(space, body, ask, params.filter(([, type]) => /^(?:view )?str$/.test(type)).map(([one]) => one));
	done.set(key, found);
	return found;
}

const all = {};
for (const [space, { functions }] of [...packages].sort()) {
	// The server itself reads part of what is sent about files.
	if (space === "media") continue;
	if (!functions.has("call") || !fs.existsSync(path.join(root, space, "guides.txt"))) continue;
	for (const { params, body } of [...functions.values()].filter(({ params }) => params[0]?.[0] === "name" && params[1]?.[1]?.includes("DocNode"))) {
		const ask = params[1][0];
		const at = body.indexOf("match name {");
		if (at < 0) continue;
		const arms = `${inside(body, at + 11)}\n`;
		const heads = [...arms.matchAll(/^ {8}("[^=\n]*") => /gm)];
		heads.forEach((head, i) => {
			const found = reads(space, arms.slice(head.index + head[0].length, heads[i + 1]?.index), ask);
			if (found.open) return;
			for (const name of words(head[1])) all[`${space}.${name}`] = [...new Set([...EVERYWHERE, ...found.names])].sort();
		});
	}
}
const text = `// Written by check/fields.mjs: the fields each operation reads.\nexport const FIELDS = {\n${Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, fields]) => `\t${JSON.stringify(name)}: ${JSON.stringify(fields.join(" "))}`).join(",\n")},\n};\n`;
const count = `${Object.keys(all).length} operations`;
if (process.argv.includes("--check")) {
	const now = fs.existsSync(list) ? fs.readFileSync(list, "utf8").replaceAll("\r\n", "\n") : "";
	if (now !== text) {
		console.log("FAIL server/fields.js is not what the packages read now. Run: node blood/check/fields.mjs");
		process.exit(1);
	}
	console.log(`the fields of ${count} are as written down`);
} else {
	fs.writeFileSync(list, text);
	console.log(`${count} written to server/fields.js`);
}
