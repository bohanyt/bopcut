// The calls the editor makes by itself. The host of the project (host/host.js) keeps every call it
// sends in its journal, and hands on the steps they made. An interface module also changes the
// project from the inside, when the person edits: those calls never passed the host. The module
// lists them (`made_surface`), and here they go where the host puts its own.
import { decode, pieces } from "./host/message.js";

/** A failed call of these kinds changed nothing, as in host/host.js. */
const NOTHING_DONE = new Set(["call", "closed", "busy", "broken", "trap", "lost"]);
const LINE_BREAK = 10;
const decoder = new TextDecoder();

/**
 * `bytes` is what the module lists: a line `[[call, answer], …]` with their lengths, a line break,
 * and their bytes in that order. Answers the answers as the host gives its own: the first line as
 * an object, with the steps to send on as `send`.
 */
export function keepMade(host, bytes) {
	const cut = bytes.indexOf(LINE_BREAK);
	const sizes = JSON.parse(decoder.decode(bytes.subarray(0, cut)));
	const answers = [];
	let at = cut + 1;
	for (const [callSize, answerSize] of sizes) {
		const call = bytes.slice(at, at + callSize);
		const { head, body } = decode(
			bytes.subarray(at + callSize, at + callSize + answerSize),
		);
		at += callSize + answerSize;
		if (!head.ok && NOTHING_DONE.has(head.kind)) continue;
		const name = decode(call).head.do;
		host.journal.add(name, call, head.ok === true);
		if (head.seen !== undefined) {
			host.writer = head.writer;
			host.seen = head.seen;
			host.next = head.next;
			host.quiet = head.quiet;
		}
		const answer = { ...head, name, send: [] };
		if (head.send) {
			const steps = pieces(
				body,
				head.send.map(([, length]) => length),
			);
			head.send.forEach(([seq], i) => {
				host.pending.set(seq, steps[i]);
				answer.send.push(steps[i]);
			});
		}
		answers.push(answer);
	}
	if (
		host.checkpointAfter &&
		host.quiet &&
		host.journal.calls.length >= host.checkpointAfter
	)
		host.checkpoint();
	return answers;
}
