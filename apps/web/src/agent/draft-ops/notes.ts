// Note ops: notes on the root timeline, and replies, resolving and deleting.
import type { DraftContext, OpOf } from "./context";
import { secs } from "../elements";
import { noteId, validNote } from "../notes";
import { assertNoteNotStale } from "../stale";
import { awaitingReview } from "@/timeline/bookmarks/review";
import { getFrameTime } from "@/timeline/bookmarks/utils";
import { generateUUID } from "@/utils/id";
import { roundMediaTime } from "@/wasm";

export function noteOp(ctx: DraftContext, op: OpOf<"note">, result: any): void {
	const { fps, find, bookmarksOfRoot, setRootBookmarks } = ctx;
	const { text, start, end, review } = op;
	if (typeof text !== "string" || !text.trim()) throw new Error("note: give text, what the note says");
	if (!validNote(text, start, undefined)) throw new Error("note: start is a second of the timeline, such as 2.5");
	if (!validNote(text, start, end)) throw new Error("note: end is a second of the timeline, not before start; leave it out for a note at one moment");
	if (review !== undefined && typeof review !== "boolean") throw new Error("note: review is true or false");
	// One clip, given as every other op takes it, is a list of one.
	const matches = op.match === undefined ? [] : Array.isArray(op.match) ? op.match : [op.match];
	const bookmarks = bookmarksOfRoot();
	const time = getFrameTime({ time: secs(op.start), fps });
	if (bookmarks.some((b) => b.time === time)) throw new Error("bookmark already exists at this time");
	const hits = matches.map(find);
	const id = generateUUID();
	bookmarks.push({ id, time, note: op.text, duration: op.end === undefined ? undefined : roundMediaTime({ time: Math.max(0, secs(op.end) - time) }), elementIds: hits.map((hit) => hit.element.id), author: "agent", resolved: false, ...(op.review && { review: "open" as const }), createdAt: new Date().toISOString() });
	setRootBookmarks(bookmarks);
	result.id = id;
}

export function replyNoteOp(ctx: DraftContext, op: OpOf<"reply-note">, result: any): void {
	const { base, now, replace, findNote } = ctx;
	const { scene, index } = findNote(op);
	const bookmarks = [...scene.bookmarks];
	result.id = op.id;
	if (typeof op.text !== "string" || !op.text.trim()) throw new Error("reply-note: give text, what the reply says");
	assertNoteNotStale({ base, now, sceneId: scene.id, noteId: op.id });
	const reply = { id: generateUUID(), text: op.text, author: "agent" as const, createdAt: new Date().toISOString() };
	bookmarks[index] = { ...bookmarks[index], replies: [...(bookmarks[index].replies ?? []), reply] };
	replace({ ...scene, bookmarks });
	result.replyId = reply.id;
}

export function resolveNoteOp(ctx: DraftContext, op: OpOf<"resolve-note">, result: any): void {
	const { base, now, replace, findNote } = ctx;
	const { scene, index } = findNote(op);
	const bookmarks = [...scene.bookmarks];
	result.id = op.id;
	if (awaitingReview(bookmarks[index])) throw new Error("the person Keeps or Rejects a note staged for review; reply to it instead");
	// Not a note the user reopened (or changed) since basedOn.
	assertNoteNotStale({ base, now, sceneId: scene.id, noteId: op.id });
	bookmarks[index] = { ...bookmarks[index], resolved: true };
	replace({ ...scene, bookmarks });
}

export function deleteNoteOp(ctx: DraftContext, op: OpOf<"delete-note">, result: any): void {
	const { base, now, replace, findNote } = ctx;
	const { scene, index } = findNote(op);
	const note = scene.bookmarks[index];
	result.id = op.id;
	// Only a note the agent wrote and the person has not answered: the person's notes and replies stay.
	if (note.author !== "agent" || note.replies?.some((reply) => reply.author !== "agent")) {
		throw new Error("only a note the agent wrote, without the person's replies, can be deleted");
	}
	if (awaitingReview(note)) throw new Error("the person Keeps or Rejects a note staged for review; reply to it instead");
	assertNoteNotStale({ base, now, sceneId: scene.id, noteId: op.id });
	replace({ ...scene, bookmarks: scene.bookmarks.filter((_, i) => i !== index) });
}
