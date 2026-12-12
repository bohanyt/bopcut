import { expect, test } from "bun:test";
import { readBytesLimited, readJsonLimited, readTextLimited, TOO_LARGE } from "./request-body";

/** A request whose body comes in `chunks`, with no declared length (as a chunked upload sends it). */
function streamed(chunks: string[], { onPull }: { onPull?: () => void } = {}) {
	let index = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			onPull?.();
			if (index < chunks.length) controller.enqueue(new TextEncoder().encode(chunks[index++]));
			else controller.close();
		},
	}, { highWaterMark: 0 });
	return new Request("http://localhost/x", { method: "POST", body, duplex: "half" } as RequestInit);
}

test("a body over the limit is refused while it is read, also without a declared length", async () => {
	let pulls = 0;
	// 10 chunks of 100 bytes, limit 250: reading stops at the third chunk, not at the end.
	const req = streamed(Array.from({ length: 10 }, () => "x".repeat(100)), { onPull: () => pulls++ });
	expect(await readBytesLimited({ req, max: 250 })).toBeNull();
	expect(pulls).toBe(3);
	// A declared length over the limit is refused before reading.
	const declared = new Request("http://localhost/x", { method: "POST", body: "x".repeat(300), headers: { "content-length": "300" } });
	expect(await readTextLimited(declared, 250)).toBeNull();
	expect(declared.bodyUsed).toBe(false);
});

test("JSON up to the limit: the value, null when it is not JSON, TOO_LARGE past the limit", async () => {
	expect(await readJsonLimited(streamed(['{"a":', "1}"]), 100)).toEqual({ a: 1 });
	// As req.json() reads it, a leading byte order mark is not part of the JSON.
	expect(await readJsonLimited(streamed(["\uFEFF[1,2]"]), 100)).toEqual([1, 2]);
	expect(await readJsonLimited(streamed(["{nope"]), 100)).toBeNull();
	expect(await readJsonLimited(new Request("http://localhost/x", { method: "POST" }), 100)).toBeNull();
	expect(await readJsonLimited(streamed(['"', "y".repeat(200), '"']), 100)).toBe(TOO_LARGE);
});

test("text is decoded as req.text() decodes it, and a body that breaks off is not JSON", async () => {
	expect(await readTextLimited(streamed(["\uFEFFhé", "llo"]), 100)).toBe("héllo");
	const broken = new Request("http://localhost/x", {
		method: "POST",
		body: new ReadableStream<Uint8Array>({ pull: (controller) => controller.error(new Error("connection reset")) }),
		duplex: "half",
	} as RequestInit);
	expect(await readJsonLimited(broken, 100)).toBeNull();
});
