// The events of a listening writer, cut into pieces as a network cuts them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { random } from "../../web/host/tests/made-up.mjs";
import { FrameReader, frame } from "../frames.js";

const join = (parts) => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

/** The reader as it was: it put everything it kept together again with every piece. To measure against. */
class ReaderBefore {
	#kept = new Uint8Array(0);

	push(chunk) {
		const all = new Uint8Array(this.#kept.length + chunk.length);
		all.set(this.#kept);
		all.set(chunk, this.#kept.length);
		const out = [];
		let at = 0;
		for (;;) {
			const end = all.indexOf(10, at);
			if (end < 0) break;
			const head = JSON.parse(new TextDecoder().decode(all.subarray(at, end)));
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

function read(reader, bytes, sizeOf) {
	const out = [];
	for (let at = 0; at < bytes.length; ) {
		const size = Math.max(1, sizeOf());
		out.push(...reader.push(bytes.subarray(at, at + size)));
		at += size;
	}
	return out;
}

test("events cut at any place come out whole and in their order", () => {
	const pick = random(3);
	const events = [];
	for (let i = 0; i < 300; i += 1) {
		const body = pick.below(3) === 0 ? null : Uint8Array.from({ length: pick.below(700) }, () => (pick.below(4) === 0 ? 10 : pick.below(256)));
		events.push({ head: { e: body ? "step" : "fine", number: i }, body });
	}
	const bytes = join(events.map((one) => frame(one.head, one.body)));
	for (const most of [1, 2, 7, 64, 5000, bytes.length]) {
		const got = read(new FrameReader(), bytes, () => 1 + pick.below(most));
		assert.equal(got.length, events.length, `pieces of up to ${most} bytes`);
		got.forEach((one, i) => {
			assert.equal(one.head.number, i);
			assert.deepEqual(one.body, events[i].body);
			if (one.body) assert.equal(one.head.bytes, events[i].body.length);
		});
	}
	// A piece that is a view of a larger buffer, as a server's sockets give them: the body is its own copy.
	const pool = Buffer.concat([Buffer.from("before"), Buffer.from(frame({ e: "step", number: 1 }, Uint8Array.of(1, 2, 3)))]);
	const [one] = new FrameReader().push(pool.subarray(6));
	pool.fill(0);
	assert.deepEqual([...one.body], [1, 2, 3]);
});

test("a 16 MB event in 64 KB pieces is put together once, not with every piece", (t) => {
	const body = new Uint8Array(16 * 1024 * 1024).fill(7);
	const bytes = join([frame({ e: "ready", last: 0 }), frame({ e: "step", number: 1 }, body), frame({ e: "fine" })]);
	const time = (reader) => {
		const start = performance.now();
		const got = read(reader, bytes, () => 64 * 1024);
		return { ms: performance.now() - start, got };
	};
	const before = time(new ReaderBefore());
	const now = time(new FrameReader());
	assert.equal(now.got.length, 3);
	assert.equal(now.got[1].body.length, body.length);
	assert.equal(now.got[1].body[body.length - 1], 7);
	assert.deepEqual(now.got.map((one) => one.head.e), before.got.map((one) => one.head.e));
	t.diagnostic(`as it was: ${before.ms.toFixed(0)} ms; now: ${now.ms.toFixed(0)} ms`);
	assert.ok(now.ms * 4 < before.ms, `the reader copies each byte a few times at most: ${now.ms.toFixed(0)} ms against ${before.ms.toFixed(0)} ms`);
});
