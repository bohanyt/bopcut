// Calls and answers of the module, as bytes: one line of JSON, a line break, then bytes that are
// passed on as they are. core/session.blood reads and writes the same form.

/** The format this host writes. An answer with a higher number is refused by name. */
export const FORMAT = 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const NOTHING = new Uint8Array(0);
const LINE_BREAK = 10;

export const toBytes = (value) =>
	value === undefined || value === null
		? NOTHING
		: typeof value === "string"
			? encoder.encode(value)
			: value;

export const toText = (bytes) => decoder.decode(bytes);

/** What the log says of a step that puts in what is there: somebody else gave a new clip or track this id first. */
export const TAKEN = /^"([^"]+)" is there already$/;

/** The ids of what edits put in: clips, tracks with their clips, notes. */
export const idsIn = (edits) =>
	(Array.isArray(edits) ? edits : []).filter((edit) => /^insert/.test(edit?.do)).flatMap(({ value }) => [value?.id, ...(Array.isArray(value?.elements) ? value.elements.map((one) => one?.id) : [])]).filter((id) => typeof id === "string" && id);

/** Edits with each id of `names` in place of what it stands for there, also in what is named after it ("text-3:content:0"). */
export function renamed(value, names) {
	if (typeof value === "string") {
		const end = value.indexOf(":");
		const [id, rest] = end < 0 ? [value, ""] : [value.slice(0, end), value.slice(end)];
		return names.has(id) ? names.get(id) + rest : value;
	}
	if (Array.isArray(value)) return value.map((one) => renamed(one, names));
	return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, renamed(one, names)])) : value;
}

/** The first of `ids` that edits speak of, or null. */
export function spokenOf(value, ids) {
	if (typeof value === "string") {
		const end = value.indexOf(":");
		const id = end < 0 ? value : value.slice(0, end);
		return ids.has(id) ? id : null;
	}
	for (const one of value && typeof value === "object" ? Object.values(value) : []) {
		const found = spokenOf(one, ids);
		if (found !== null) return found;
	}
	return null;
}

/** The bytes of the call `name` with the fields of its first line and what follows it. */
export function encodeCall(name, fields, body) {
	const line = encoder.encode(
		JSON.stringify({ v: FORMAT, do: name, ...fields }),
	);
	const rest = toBytes(body);
	const out = new Uint8Array(line.length + 1 + rest.length);
	out.set(line);
	out[line.length] = LINE_BREAK;
	out.set(rest, line.length + 1);
	return out;
}

/**
 * The first line of a call or an answer as an object, and the bytes after it. `body` is a view of
 * `bytes`, not a copy.
 */
export function decode(bytes) {
	let cut = bytes.indexOf(LINE_BREAK);
	if (cut < 0) cut = bytes.length;
	let head;
	try {
		head = JSON.parse(decoder.decode(bytes.subarray(0, cut)));
	} catch {
		head = null;
	}
	if (!head || typeof head !== "object" || Array.isArray(head))
		return {
			head: failure("call", "the first line is not a JSON object"),
			body: NOTHING,
		};
	if (!(head.v <= FORMAT))
		return {
			head: failure(
				"call",
				`this is from a newer version of the editor (format ${head.v}, up to ${FORMAT} can be read)`,
			),
			body: NOTHING,
		};
	return { head, body: bytes.subarray(Math.min(cut + 1, bytes.length)) };
}

export const failure = (kind, why, more) => ({
	v: FORMAT,
	ok: false,
	kind,
	why,
	...more,
});

/** Cuts `body` into pieces of the given lengths. */
export function pieces(body, lengths) {
	const out = [];
	let at = 0;
	for (const length of lengths) {
		out.push(body.slice(at, at + length));
		at += length;
	}
	return out;
}
