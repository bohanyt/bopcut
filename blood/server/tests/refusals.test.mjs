// What the server refuses, for a page in Indonesian (web/refusals.js). Reads the source: a new refusal that a person can
// meet has to get its line there, or it says here why nobody meets it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { indonesianOf } from "../../web/refusals.js";

/** What answers the page. The words of agents.js and look.js are for agents, and those a person meets are in the table too. */
const ASKED = [
	"brief", "bundle", "carry", "disk", "elsewhere", "elsewhere-http", "files", "folders-http", "fonts", "given-http", "heic", "link-words", "links", "live", "matte-http", "media-http", "models", "models-http", "older", "older-http", "picture",
	"pictures", "playable", "projects-http", "public", "room", "separate", "setup-http", "small", "sounds", "sounds-http", "speak", "speak-http", "store", "takeover", "template-file", "templates", "templates-http", "versions-http", "voice-http", "web-picture",
].map((name) => `server/${name}.js`);
const FILES = [...ASKED, "app/tools.js", "app/updates-http.js", "web/host/seat.js"];

/** Only a program that asks wrongly hears these: the page never does. */
const FOR_PROGRAMS = [
	/\b(Send|Name one with) ["{`]|\bSend (GET|POST|PUT|one of|what)\b|^Send /,
	/^"[\w{}]+"( and "\w+")? (is|are|takes|means)\b(?! no (public|name|video|picture)| a whole| larger| an opened| outside)/,
	/^(The address|There is nothing at this address|Only (programs|this|the (person|editor))|This is no (name of|small picture|sound of|video of|template|project))/,
	/media\.\w+/,
	/^\{\d\}$/,
	/The program that speaks here|There is no (voice|source) "|"\{\d\}" is a (file|folder)|is no (project|name of a package|name to keep)|is outside the folders|folders deep|has more than \{\d\} files|lists no model/,
	/^The caller left|^The file has \{1\} bytes|^The name of the file is missing|^Say how fast in|^There is no \{1\} "\{2\}"\. There are|There are no captions|This video has no captions|A stream that still runs has no captions|This site's captions|The body is not|^Nothing was added|^At most \{\d\} texts/,
];

/** The texts in the brackets that begin at `from`, with {1}, {2} for what is filled in. */
function textsIn(code, from) {
	const out = [];
	let deep = 0;
	for (let at = from; at < code.length; at += 1) {
		const sign = code[at];
		if (sign === "/" && code[at + 1] === "/" && /\s/.test(code[at - 1])) at = code.indexOf("\n", at);
		else if ("([{".includes(sign)) deep += 1;
		else if (")]}".includes(sign)) {
			deep -= 1;
			if (!deep) break;
		} else if ("\"'`".includes(sign)) {
			let text = "";
			let holes = 0;
			for (at += 1; code[at] !== sign; at += 1) {
				if (code[at] === "\\") text += code[(at += 1)];
				else if (sign === "`" && code[at] === "$" && code[at + 1] === "{") {
					text += `{${(holes += 1)}}`;
					const start = at + 1;
					let inside = 0;
					for (at = start; ; at += 1) {
						if (code[at] === "{") inside += 1;
						if (code[at] === "}" && !(inside -= 1)) break;
					}
					out.push(...textsIn(code, start));
				} else text += code[at];
			}
			out.push(text);
		}
	}
	return out;
}

const isLine = (text) => /^["{A-Z]/.test(text) && / \S+ /.test(text) && /[a-z]/.test(text);

test("what the server refuses is said in Indonesian too", () => {
	const missing = [];
	let known = 0;
	for (const file of FILES) {
		const code = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
		const texts = [];
		for (const { index, 0: found } of code.matchAll(/\b(?:Refusal|refuse|refused|cant|bad|damaged|no|over|fail|Error)\(/g)) texts.push(...textsIn(code, index + found.length - 1).filter((text) => isLine(text) || found === "damaged(").map((text) => (found === "damaged(" ? `This project file can't be opened: ${text}.` : text)));
		for (const [, text] of code.matchAll(/^(?:export )?const [A-Z_]+ = "((?:[^"\\]|\\.)*)";$/gm)) texts.push(...[text.replaceAll('\\"', '"')].filter((one) => isLine(one) && /[.!?]$/.test(one)));
		for (const text of new Set(texts)) {
			if (FOR_PROGRAMS.some((one) => one.test(text))) continue;
			if (indonesianOf(text.replace(/\{\d\}/g, "7")) ?? indonesianOf(text)) known += 1;
			else missing.push(`${file}: ${text}`);
		}
	}
	assert.deepEqual(missing, [], "web/refusals.js has no line for these");
	assert.ok(known > 90, `only ${known} were found`);
});

test("why a file is no font is said in Indonesian too, in the sentence that it stands in", () => {
	const reasons = ["font-file.js", "../web/font-names.js"].flatMap((file) => {
		const code = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
		return [...code.matchAll(/(?<=throw .*)(["`])((?:it|a|the) (?:(?!\1).)+)\1/g)].map(([, , text]) => text.replace(/\$\{[^}]*\}/g, "7"));
	});
	assert.ok(reasons.length > 10, reasons.join("; "));
	assert.deepEqual([...new Set(reasons)].filter((one) => !indonesianOf(one)), []);
	assert.equal(indonesianOf('"a.ttf" can\'t be read as a font: it holds several fonts.'), '"a.ttf" tidak terbaca sebagai font: isinya beberapa font sekaligus.');
});

test("a reason inside a reason, what is filled in, and a line nobody knows", () => {
	assert.equal(indonesianOf('"clip.mp4" has no sound.'), '"clip.mp4" tidak ada suaranya.');
	assert.equal(indonesianOf("The disk is full. Your changes stay in this window and are written as soon as that works again."), "Disk penuh. Perubahanmu tetap ada di jendela ini dan disimpan begitu bisa lagi.");
	assert.equal(indonesianOf('"{2}.heic": It is larger than 60 MB.'), '"{2}.heic": Lebih besar dari 60 MB.');
	assert.equal(indonesianOf("Something else happened."), null);
});
