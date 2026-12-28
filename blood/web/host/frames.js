// What a listening writer gets, one event after the other, in the form of the module's calls: a
// line of JSON, and when the line has "bytes", that many bytes and a line break after it. So a step
// crosses as the bytes the log wrote, and nothing reads or writes it on the way.
//
//   {"e":"step","number":13,"bytes":212}
//   …212 bytes…
//   {"e":"ready","line":"4f0c…","last":13,"answered":4,"refused":[]}
//
// This file runs in a page and in the server. (The frames of a video are web/frames.js.)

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

/**
 * Takes the bytes of a stream as they come and answers the events that are whole. A large event that
 * comes in many pieces is put together once, when its last piece is there, not again with every piece.
 */
export class FrameReader {
	#parts = [];
	#length = 0;
	/** No event can be whole before this many bytes are kept. */
	#want = 0;

	push(chunk) {
		if (chunk.length) {
			this.#parts.push(chunk);
			this.#length += chunk.length;
		}
		if (this.#length < this.#want || !this.#length) return [];
		let all = this.#parts[0];
		if (this.#parts.length > 1) {
			all = new Uint8Array(this.#length);
			let to = 0;
			for (const part of this.#parts) {
				all.set(part, to);
				to += part.length;
			}
		}
		const out = [];
		let at = 0;
		let want = 0;
		for (;;) {
			const end = all.indexOf(LINE_BREAK, at);
			if (end < 0) {
				want = all.length - at + 1;
				break;
			}
			const head = JSON.parse(decoder.decode(all.subarray(at, end)));
			if (head.bytes === undefined) {
				out.push({ head, body: null });
				at = end + 1;
				continue;
			}
			const next = end + 1 + head.bytes + 1;
			if (next > all.length) {
				want = next - at;
				break;
			}
			// A copy of its own: the piece it came in may be a view of a larger buffer.
			out.push({ head, body: Uint8Array.prototype.slice.call(all, end + 1, next - 1) });
			at = next;
		}
		const rest = all.subarray(at);
		this.#parts = rest.length ? [rest] : [];
		this.#length = rest.length;
		this.#want = rest.length ? want : 0;
		return out;
	}
}
