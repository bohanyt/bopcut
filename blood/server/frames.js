// What a listening writer gets, one event after the other, in the form of the module's calls: a
// line of JSON, and when the line has "bytes", that many bytes and a line break after it. So a step
// crosses as the bytes the log wrote, and nothing reads or writes it on the way.
//
//   {"e":"step","number":13,"bytes":212}
//   …212 bytes…
//   {"e":"ready","line":"4f0c…","last":13,"answered":4,"refused":[]}
//
// This file runs in a page too: it uses nothing of the server.

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const LINE_BREAK = 10;

/** The bytes of one event. */
export function frame(head, body) {
	if (!body) return encoder.encode(`${JSON.stringify(head)}\n`);
	const line = encoder.encode(`${JSON.stringify({ ...head, bytes: body.length })}\n`);
	const out = new Uint8Array(line.length + body.length + 1);
	out.set(line);
	out.set(body, line.length);
	out[out.length - 1] = LINE_BREAK;
	return out;
}

/** Takes the bytes of a stream as they come and answers the events that are whole. */
export class FrameReader {
	#kept = new Uint8Array(0);

	push(chunk) {
		const all = new Uint8Array(this.#kept.length + chunk.length);
		all.set(this.#kept);
		all.set(chunk, this.#kept.length);
		const out = [];
		let at = 0;
		for (;;) {
			const end = all.indexOf(LINE_BREAK, at);
			if (end < 0) break;
			const head = JSON.parse(decoder.decode(all.subarray(at, end)));
			if (head.bytes === undefined) {
				out.push({ head, body: null });
				at = end + 1;
				continue;
			}
			const next = end + 1 + head.bytes + 1;
			if (next > all.length) break;
			out.push({ head, body: all.slice(end + 1, next - 1) });
			at = next;
		}
		this.#kept = all.slice(at);
		return out;
	}
}
