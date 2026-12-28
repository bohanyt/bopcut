// Notes of an agent and of a person, and edits that wait for an answer. "@note:words" is the id of the note with these words.
import { act, asked, film, person, say, text } from "./kit.mjs";

const review = (name, more) => say(`review.${name}`, null, more);
const words = (list) => list.map((one) => one.replace(/\s+/g, " ").trim()).sort().join(" | ");

export const reviewScripts = [
	{
		name: "review-notes",
		start: [film("one", 0, 4), film("two", 4, 3), text("title", "Hello there", 1, 2)],
		actions: [
			act("a note at a time", { op: "note", text: "Is this pause meant?", start: 2.5, end: 3 }, review("note", { text: "Is this pause meant?", start: 2.5, end: 3 })),
			act("a note on a clip", { op: "note", text: "Too large?", start: 1, match: [{ agentId: "title" }] }, review("note", { text: "Too large?", start: 1, clip: "@title" })),
			act("an answer", { op: "reply-note", id: "@note:Is this pause", text: "I made it shorter" }, review("answer", { note: "@note:Is this pause", text: "I made it shorter" })),
			act("done", { op: "resolve-note", id: "@note:Is this pause" }, review("resolve", { note: "@note:Is this pause" })),
			asked("what is open", { tool: "get_notes" }, review("notes"), (old, [now]) => [["the open notes", words((old.notes ?? []).filter((n) => !n.resolved).map((n) => n.text ?? n.note)), words((now.values?.notes ?? []).map((n) => n.text))]]),
			act("one taken away", { op: "delete-note", id: "@note:Too large" }, review("delete", { note: "@note:Too large" })),
			act("a chapter", { op: "note", text: "Chapter: The fight", start: 4 }, review("note", { text: "Chapter: The fight", start: 4 })),
		],
	},
	{
		name: "review-held",
		start: [film("one", 0, 4), film("two", 4, 3), text("title", "Hello there", 1, 2)],
		actions: [
			act("an edit that waits", { op: "note", text: "A tight cut", start: 1, review: true, match: [{ agentId: "title" }] }, review("note", { text: "A tight cut", start: 1, review: true, clip: "@title" })),
			act("it can't be changed", { op: "set", match: { agentId: "title" }, start: 2 }, say("agent.move", "title", { start: 2 }), { no: true }),
			act("nor taken away", { op: "delete", match: { agentId: "title" } }, say("agent.remove", "title"), { no: true }),
			act("nor its note", { op: "resolve-note", id: "@note:A tight cut" }, review("resolve", { note: "@note:A tight cut" }), { no: true }),
			act("another clip can", { op: "set", match: { agentId: "two" }, params: { opacity: 0.5 } }, say("agent.opacity", "two", { value: 0.5 })),
			act("one at a cut holds both sides", { op: "note", text: "This cut", start: 4, review: true }, review("note", { text: "This cut", start: 4, review: true })),
			act("so the second waits too", { op: "set", match: { agentId: "two" }, params: { opacity: 1 } }, say("agent.opacity", "two", { value: 1 }), { no: true }),
			person("kept", async (o) => { await o.press("Notes"); await o.press(/^Keep/); }, ({ after }) => review("keep", { note: after.scenes[0].bookmarks.find((n) => n.review === "kept").id, person: true })),
		],
	},
];
