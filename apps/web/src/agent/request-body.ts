// Request bodies read up to a limit, checked while they are read: `req.json()`, `req.text()` and
// `req.formData()` hold a body of any size in memory before a route can look at its size.

/** What `readJsonLimited` gives for a body over its limit. */
export const TOO_LARGE: unique symbol = Symbol("too large");

/** The answer to a body over its limit. */
export const tooLargeResponse = (error = "Request too large") => Response.json({ error }, { status: 413 });

/**
 * A request's JSON, null when it is not JSON (or could not be read), or TOO_LARGE when it has more than
 * `max` bytes (checked while it is read: `req.json()` would hold any size in memory first).
 */
export async function readJsonLimited(req: Request, max: number): Promise<unknown> {
	const text = await readTextLimited(req, max).catch(() => "");
	if (text === null) return TOO_LARGE;
	try {
		// The text was decoded as req.json() decodes it (a leading byte order mark dropped).
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/** A request's text, or null when it has more than `max` bytes (checked while it is read, not after). */
export async function readTextLimited(req: Request, max: number): Promise<string | null> {
	const bytes = await readBytesLimited({ req, max });
	// Decoded as req.text() does: a leading byte order mark is dropped.
	return bytes === null ? null : new TextDecoder().decode(bytes);
}

/** A request's bytes, or null when it has more than `max` (checked while it is read, not after). */
export async function readBytesLimited({ req, max }: { req: Request; max: number }): Promise<Uint8Array<ArrayBuffer> | null> {
	if (Number(req.headers.get("content-length") ?? 0) > max) return null;
	if (!req.body) return new Uint8Array(0);
	const reader = req.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return bytes;
}
