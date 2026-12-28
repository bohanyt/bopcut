// Opens files of a project in ranges, for video and sound alike. A file that changes on the disk while it is open
// must not be read half old and half new: the first answer names its bytes (`ETag`), each part asks for the same
// ones (`If-Match`), and when the server says they are gone, `changed()` is told once.

import { ALL_FORMATS, Input, UrlSource } from "mediabunny";

/** `cache` is how many bytes of the file are kept in memory. */
export function openInput(address, { cache, changed }) {
	let tag = null;
	let isGone = false;
	const pinned = async (request, init = {}) => {
		const headers = new Headers(init.headers);
		if (tag) headers.set("If-Match", tag);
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
