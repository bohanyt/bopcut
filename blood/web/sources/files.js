// Opens files of a project with the reader of media files, a part at a time: see `parts.js`.

import { ALL_FORMATS, Input, UrlSource } from "mediabunny";
import { partsOf } from "./parts.js";

/** `cache` is how many bytes of the file are kept in memory. For the rest see `partsOf`. */
export function openInput(address, { cache, changed, mayGo = false }) {
	const { fetchFn, isGone } = partsOf(changed, mayGo);
	const source = new UrlSource(address, { maxCacheSize: cache, fetchFn, getRetryDelay: (tries) => (tries < 2 && !isGone() ? 0.3 : null) });
	return new Input({ formats: ALL_FORMATS, source });
}
