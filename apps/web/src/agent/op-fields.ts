// The fields of a draft op beside those of its element. What is meant is taken when it can only mean one thing: a
// clip named beside `match` or as a plain name, an element's fields written beside `element`. A field the op does not
// read fails it, as it does for `set`: dropped unnoticed, the clip would not be the one asked for.
import type { DraftOp } from "./draft";
import { isElementField } from "./added-fields";
import { heldMeant } from "./held-field";

type Fields = Record<string, unknown>;

/** Ops on one clip, which `match` names. */
const ON_ONE_CLIP: ReadonlySet<string> = new Set([
	"set", "delete", "replace", "animate", "ungroup", "roll", "slip", "slide", "freeze", "motion", "transition", "split-layout", "face-follow", "follow-point", "split-shots", "angles", "typing-sound",
]);
const ON_A_NOTE: ReadonlySet<string> = new Set(["reply-note", "resolve-note", "delete-note"]);
/** What every op takes (see DraftOp). */
const EVERY = ["op", "onConflict", "take", "force"];
/** What the ops take that did not say so when they were given more; the others check their own. */
const TAKES: Partial<Record<DraftOp["op"], readonly string[]>> = {
	add: ["track", "element"],
	replace: ["match", "element", "track"],
	delete: ["match"],
	group: ["match", "agent_id", "name", "space"],
	ungroup: ["match"],
	"typing-sound": ["match", "volume", "track", "agent_id"],
	mix: ["name", "from", "shape", "width", "height", "empty"],
};
const RANGE = "it removes the whole clip; to take out only some seconds, use cut {start, end}, or set duration and trimStart";
const HINTS: Record<string, Record<string, string>> = {
	delete: { start: RANGE, end: RANGE, duration: RANGE, from: RANGE, to: RANGE },
	mix: { canvas: "send width and height", aspect: "send shape: tall, wide or square", ratio: "send shape: tall, wide or square", sceneId: "the scene it is copied from goes in from" },
};
const HEX = /^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

const isFields = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);

/** Colours written without their #, which a canvas would not take. */
function withColours<T extends Fields>(holder: T): T {
	if (!isFields(holder.params)) return holder;
	const bare = Object.entries(holder.params).filter(([key, value]) => /colou?r$/i.test(key) && typeof value === "string" && HEX.test(value));
	return bare.length ? { ...holder, params: { ...holder.params, ...Object.fromEntries(bare.map(([key, value]) => [key, `#${value as string}`])) } } : holder;
}

/** The op as it is meant; the same object when it is written as the docs have it. */
export function meantOp(given: DraftOp): DraftOp {
	if (!isFields(given) || typeof given.op !== "string") return given;
	let op: Fields = withColours(given as Fields);
	const name = given.op;
	if (ON_ONE_CLIP.has(name) && op.match === undefined) {
		const key = ["agentId", "agent_id", "id"].find((each) => typeof op[each] === "string");
		if (key) {
			const { [key]: clip, ...rest } = op;
			op = { ...rest, match: key === "id" ? { id: clip, agentId: clip } : { agentId: clip } };
		}
	}
	if (ON_A_NOTE.has(name) && op.id === undefined && typeof op.noteId === "string") {
		const { noteId, ...rest } = op;
		op = { ...rest, id: noteId };
	}
	if ((name === "add" || name === "replace") && (op.element === undefined || isFields(op.element))) {
		const element = op.element as Fields | undefined;
		const beside = Object.keys(op).filter((key) => isElementField(key) && !TAKES[name]?.includes(key) && !(element && Object.hasOwn(element, key)));
		if (beside.length) {
			op = { ...Object.fromEntries(Object.entries(op).filter(([key]) => !beside.includes(key))), element: { ...element, ...Object.fromEntries(beside.map((key) => [key, op[key]])) } };
		}
	}
	if (isFields(op.element)) {
		const element = withColours(op.element);
		if (element !== op.element) op = { ...op, element };
	}
	// A camera held by hand, written as one field, is the clip's held.* settings.
	return heldMeant(op) as DraftOp;
}

/** Throws for a field the op does not read. */
export function checkOpFields(op: DraftOp): void {
	const takes = TAKES[op?.op];
	if (!takes) return;
	const unknown = Object.keys(op).filter((key) => !takes.includes(key) && !EVERY.includes(key));
	if (!unknown.length) return;
	const hints = new Set(unknown.flatMap((key) => {
		if (HINTS[op.op]?.[key]) return [HINTS[op.op][key]];
		return "element" in op && isElementField(key) ? [`${key} is in element already`] : [];
	}));
	throw new Error(`${op.op}: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}${hints.size ? ` (${[...hints].join("; ")})` : ""}; ${op.op} takes ${takes.join(", ")}`);
}
