// Splits source text into what can be compared between two trees: tokens, texts, comments, names
// and runs of numbers. One reader for every language here; it only has to split the same text the
// same way on both sides.

export const CODE = new Set(["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts", "wgsl", "glsl", "frag", "vert", "inc", "css", "html", "htm", "rs", "blood"]);
/// Kinds where one side can be a letter-for-letter copy of the other. Blood and Rust are read too,
/// because a shader can sit in a text of theirs.
export const COPYABLE = new Set(["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts", "wgsl", "glsl", "frag", "vert", "inc", "css", "html", "htm"]);

export const kind_of = (path) => {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const dot = name.lastIndexOf(".");
	return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
};

export const KEYWORDS = new Set(
	(
		"abstract as async await break case catch class const continue debugger declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface is keyof let namespace new null of private protected public readonly return set static super switch this throw true try type typeof undefined var void while with yield " +
		// shaders
		"fn struct alias override loop continuing discard switch bitcast array ptr sampler texture_2d texture_external f32 f16 i32 u32 bool vec2 vec3 vec4 vec2f vec3f vec4f vec2i vec3i vec4i vec2u vec3u vec4u mat2x2 mat3x3 mat4x4 mat2x2f mat3x3f mat4x4f uniform storage read write read_write vertex fragment compute location binding group builtin attribute varying precision highp mediump lowp float int uint " +
		// Rust and Blood
		"pub priv mod use impl trait match mut ref self Self crate where unsafe dyn move loop fails str"
	).split(" "),
);

export const IDENT = 0, KEYWORD = 1, NUMBER = 2, STRING = 3, PUNCT = 4;

const OPERATORS = ["===", "!==", "...", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "->", "::", "<<", ">>"];
const REGEX_AFTER = new Set(["return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "do", "yield", "await"]);

const is_start = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
const is_digit = (c) => c >= 48 && c <= 57;
const is_part = (c) => is_start(c) || is_digit(c);

function fnv(text, seed = 0x811c9dc5) {
	let h = seed;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
	return h | 0;
}
export const hash_text = fnv;

/// `0.50`, `.5` and `0.5f` are one number.
function number_form(text) {
	const plain = text.replace(/_/g, "").toLowerCase();
	const body = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?[fuihln]?$/.test(plain) ? plain.replace(/[fuihln]$/, "") : plain;
	const value = Number(body);
	return Number.isFinite(value) ? String(value) : plain;
}

/// Reads `text` and gives its tokens as parallel lists. Comments go to `comments` with their line,
/// texts in quotes to `texts`. What sits in a template or raw text is read as code as well, so a
/// shader in a text gives the tokens of a shader in a file.
export function read(text, kind) {
	const out = { type: [], hash: [], line: [], word: [], comments: [], texts: [] };
	scan(text, kind, 1, out, 0);
	return out;
}

function scan(text, kind, first_line, out, depth) {
	const line_comments = kind !== "css";
	const slash_texts = kind !== "css" && kind !== "html" && kind !== "htm" && kind !== "wgsl" && kind !== "glsl" && kind !== "rs" && kind !== "blood";
	const n = text.length;
	let i = 0, line = first_line;
	const push = (type, word, at_line) => {
		// A reformatter adds and drops these, so they count for nothing.
		if (type === PUNCT && word === ";") return;
		if (type === PUNCT && (word === ")" || word === "]" || word === "}")) {
			const last = out.type.length - 1;
			if (last >= 0 && out.type[last] === PUNCT && out.word[last] === ",") { out.type.pop(); out.hash.pop(); out.line.pop(); out.word.pop(); }
		}
		out.type.push(type);
		out.hash.push(fnv(word, type === STRING ? 0x1234567 : type === NUMBER ? 0x7654321 : 0x811c9dc5));
		out.line.push(at_line);
		out.word.push(word);
	};
	while (i < n) {
		const c = text.charCodeAt(i);
		if (c === 10) { line++; i++; continue; }
		if (c <= 32 || c === 0xfeff) { i++; continue; }
		const next = i + 1 < n ? text.charCodeAt(i + 1) : 0;
		// comments
		if (c === 47 && next === 47 && line_comments) {
			let end = text.indexOf("\n", i);
			if (end < 0) end = n;
			out.comments.push({ line, text: text.slice(i + 2, end) });
			i = end;
			continue;
		}
		if (c === 47 && next === 42) {
			let end = text.indexOf("*/", i + 2);
			if (end < 0) end = n - 2;
			const body = text.slice(i + 2, end);
			out.comments.push({ line, text: body });
			for (let k = 0; k < body.length; k++) if (body.charCodeAt(k) === 10) line++;
			i = end + 2;
			continue;
		}
		if (c === 60 && text.startsWith("<!--", i)) {
			let end = text.indexOf("-->", i + 4);
			if (end < 0) end = n - 3;
			const body = text.slice(i + 4, end);
			out.comments.push({ line, text: body });
			for (let k = 0; k < body.length; k++) if (body.charCodeAt(k) === 10) line++;
			i = end + 3;
			continue;
		}
		// raw texts of Rust and Blood: r"…", r#"…"#
		if (c === 114 && (next === 34 || next === 35) && (kind === "rs" || kind === "blood")) {
			let j = i + 1, marks = 0;
			while (text.charCodeAt(j) === 35) { marks++; j++; }
			if (text.charCodeAt(j) === 34) {
				const close = '"' + "#".repeat(marks);
				let end = text.indexOf(close, j + 1);
				if (end < 0) end = n;
				const body = text.slice(j + 1, end);
				out.texts.push({ line, text: body });
				push(PUNCT, "`", line);
				if (depth < 3) scan(body, "wgsl", line, out, depth + 1);
				for (let k = 0; k < body.length; k++) if (body.charCodeAt(k) === 10) line++;
				push(PUNCT, "`", line);
				i = end + close.length;
				continue;
			}
		}
		// template texts
		if (c === 96) {
			let j = i + 1;
			while (j < n && text.charCodeAt(j) !== 96) j += text.charCodeAt(j) === 92 ? 2 : 1;
			const body = text.slice(i + 1, Math.min(j, n));
			out.texts.push({ line, text: body });
			push(PUNCT, "`", line);
			if (depth < 3) scan(body, kind === "ts" || kind === "tsx" ? "ts" : "js", line, out, depth + 1);
			for (let k = 0; k < body.length; k++) if (body.charCodeAt(k) === 10) line++;
			push(PUNCT, "`", line);
			i = j + 1;
			continue;
		}
		// texts in quotes, on one line
		if (c === 34 || c === 39) {
			let j = i + 1, closed = false;
			while (j < n) {
				const d = text.charCodeAt(j);
				if (d === 92) { j += 2; continue; }
				if (d === 10) break;
				if (d === c) { closed = true; break; }
				j++;
			}
			if (closed) {
				const body = text.slice(i + 1, j);
				out.texts.push({ line, text: body });
				push(STRING, body, line);
				i = j + 1;
				continue;
			}
			push(PUNCT, text[i], line);
			i++;
			continue;
		}
		// a pattern between slashes
		if (c === 47 && slash_texts && next !== 61 && next !== 32) {
			const last = out.type.length - 1;
			const before = last < 0 ? "" : out.word[last];
			const opens = last < 0 || (out.type[last] === PUNCT && before !== ")" && before !== "]" && before !== "}" && before !== "<") || (out.type[last] === KEYWORD && REGEX_AFTER.has(before));
			if (opens) {
				let j = i + 1, closed = false, in_set = false;
				while (j < n) {
					const d = text.charCodeAt(j);
					if (d === 92) { j += 2; continue; }
					if (d === 10) break;
					if (d === 91) in_set = true;
					else if (d === 93) in_set = false;
					else if (d === 47 && !in_set) { closed = true; break; }
					j++;
				}
				if (closed) {
					push(STRING, text.slice(i, j + 1), line);
					i = j + 1;
					while (i < n && is_part(text.charCodeAt(i))) i++;
					continue;
				}
			}
		}
		if (is_digit(c) || (c === 46 && is_digit(next))) {
			let j = i + 1;
			while (j < n) {
				const d = text.charCodeAt(j);
				if (is_digit(d) || d === 46 || d === 95 || (d >= 65 && d <= 90) || (d >= 97 && d <= 122)) { j++; continue; }
				if ((d === 43 || d === 45) && (text.charCodeAt(j - 1) | 32) === 101 && !/^0x/i.test(text.slice(i, i + 2))) { j++; continue; }
				break;
			}
			// `1..2` and `x.0.y` are not numbers with two dots.
			const dots = text.indexOf("..", i);
			if (dots >= i && dots < j) j = dots;
			push(NUMBER, number_form(text.slice(i, j)), line);
			i = j;
			continue;
		}
		if (is_start(c)) {
			let j = i + 1;
			while (j < n && is_part(text.charCodeAt(j))) j++;
			const word = text.slice(i, j);
			push(KEYWORDS.has(word) ? KEYWORD : IDENT, word, line);
			i = j;
			continue;
		}
		let op = "";
		for (const o of OPERATORS) if (text.startsWith(o, i)) { op = o; break; }
		if (!op) op = text[i];
		push(PUNCT, op, line);
		i += op.length;
	}
}

/// Lower case, signs and spaces squeezed: how two sentences are compared.
export function plain_sentence(text) {
	return text
		.replace(/\$\{[^}]*\}|\$[A-Za-z_][\w.]*|\{[\w.]*\}|%[sd]/g, " # ")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}#']+/gu, " ")
		.trim();
}

export const word_count = (plain) => (plain ? plain.split(" ").filter((w) => /\p{L}{2}/u.test(w)).length : 0);

/// The sentences of a run of comment lines: joined across lines, split at full stops.
export function comment_sentences(comments) {
	const out = [];
	let run = "", start = 0, last = -2;
	const flush = () => {
		if (!run) return;
		for (const part of run.split(/(?<=[.!?])\s+|\s*\n\s*\n\s*/)) {
			const plain = plain_sentence(part.replace(/^[\s/*!-]+/, ""));
			if (plain) out.push({ line: start, plain });
		}
		run = "";
	};
	for (const c of comments) {
		const body = c.text.replace(/^[/!*\s]+/gm, "").trim();
		if (c.line > last + 1 || c.text.includes("\n")) flush();
		if (!run) start = c.line;
		run += (run ? " " : "") + body;
		last = c.line + (c.text.match(/\n/g)?.length ?? 0);
		if (c.text.includes("\n")) flush();
	}
	flush();
	return out;
}

/// `snapThresholdPx`, `snap_threshold_px` and `SNAP_THRESHOLD_PX` are one name: its parts in lower case.
export function name_parts(word) {
	return word
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.split(/[\s_$]+/)
		.filter(Boolean)
		.map((p) => p.toLowerCase());
}
