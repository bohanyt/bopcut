// Reads files of a project in ranges, for video and sound alike, in a page and in a worker. A file that changes on the
// disk while it is open must not be read half old and half new: the first answer names its bytes (`ETag`), each part
// asks for the same ones (`If-Match`), and when the server says they are gone, `changed()` is told once.
//
// The reader asks for all that follows a place, and hangs up when it has enough. By then more was sent than anybody
// reads, so each request ends where the reader is going to stop: after half a megabyte, and when it goes on, after
// twice as much each time.

/** The least the reader takes at once, and the most it goes ahead. */
const LEAST = 512 * 1024;
const MOST = 8 * 1024 * 1024;

/** For the checks: how many parts were asked for. While that goes up a slow computer is at work, and not stuck. */
export const parts = { asked: 0 };

/**
 * What a file reader calls to get a part: as `fetch`, for one file. `changed()` is told when the file has other bytes
 * now; `isGone()` says so after that. With `mayGo` one that is not there any more counts as that too.
 */
export function partsOf(changed, mayGo = false) {
	let tag = null;
	let isGone = false;
	/** Where a request ended: where the stretch began that it belongs to. */
	const begun = new Map();
	const fetchFn = async (request, init = {}) => {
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
		parts.asked++;
		const response = await fetch(request, { ...init, headers });
		if (response.status === 412 || (mayGo && response.status === 404)) {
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
	return { fetchFn, isGone: () => isGone };
}

/** Opens a file with the parts of the file reader. `cache` is how many bytes of it are kept in memory. For the rest see `partsOf`. */
export function inputOf({ ALL_FORMATS, Input, UrlSource }, address, { cache, changed, mayGo = false }) {
	const { fetchFn, isGone } = partsOf(changed, mayGo);
	const source = new UrlSource(address, { maxCacheSize: cache, fetchFn, getRetryDelay: (tries) => (tries < 2 && !isGone() ? 0.3 : null) });
	return new Input({ formats: ALL_FORMATS, source });
}
