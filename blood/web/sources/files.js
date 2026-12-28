// Opens files of a project in ranges, for video and sound alike. A file that changes on the disk while it is open
// must not be read half old and half new: the first answer names its bytes (`ETag`), each part asks for the same
// ones (`If-Match`), and when the server says they are gone, `changed()` is told once.
//
// The reader asks for all that follows a place, and hangs up when it has enough. The browser does not give back all
// the memory of an answer that was left in the middle, so each request ends where the reader is going to stop: it
// reads half a megabyte, and when it goes on, twice as much each time.

import { ALL_FORMATS, Input, UrlSource } from "mediabunny";

/** The least the reader takes at once, and the most it goes ahead. */
const LEAST = 512 * 1024;
const MOST = 8 * 1024 * 1024;

/** `cache` is how many bytes of the file are kept in memory. */
export function openInput(address, { cache, changed }) {
	let tag = null;
	let isGone = false;
	/** Where a request ended: where the stretch began that it belongs to. */
	const begun = new Map();
	const pinned = async (request, init = {}) => {
		const headers = new Headers(init.headers);
		if (tag) headers.set("If-Match", tag);
		const from = Number(/^bytes=(\d+)-$/.exec(headers.get("Range") ?? "")?.[1] ?? NaN);
		if (from >= 0) {
			const start = begun.get(from) ?? from;
			const end = from + Math.min(MOST, Math.max(LEAST, from - start));
			begun.delete(from);
			begun.set(end, start);
			headers.set("Range", `bytes=${from}-${end - 1}`);
		}
		const response = await fetch(request, { ...init, headers });
		if (response.status === 412) {
			if (!isGone) {
				isGone = true;
				changed();
			}
			throw Error("the file changed while it was open");
		}
		// A weak tag does not promise the same bytes, and cannot be asked for.
		const now = response.headers.get("ETag");
		if (response.ok && now && !now.startsWith("W/")) tag ??= now;
		return response;
	};
	const source = new UrlSource(address, { maxCacheSize: cache, fetchFn: pinned, getRetryDelay: (tries) => (tries < 2 && !isGone ? 0.3 : null) });
	return new Input({ formats: ALL_FORMATS, source });
}
