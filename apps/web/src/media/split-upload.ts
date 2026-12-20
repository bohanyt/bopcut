// What the editor sends to join a split recording's parts on its server (#1623): one body with a line of JSON (the
// manifest) and then the files one after another, so the browser streams them from disk and nothing is held in
// memory. Read by split-upload-server.
export type JoinManifest = {
	/** In time order: each file's bytes, when it starts in the recording and how long its picture runs (seconds). */
	parts: { size: number; start: number; duration: number }[];
	fps: number;
	/** Each part where it started, the gaps filled; else one right after the other. */
	realTime: boolean;
	/** The browser decodes the parts as they are: with no gaps to fill they are put together without encoding. */
	playable: boolean;
};

/** More parts than this are not joined in one request. */
export const MAX_JOIN_PARTS = 2000;
/** Far more than a manifest of MAX_JOIN_PARTS takes. */
export const MAX_MANIFEST_BYTES = 1024 * 1024;

/** The body for `POST /api/agent/video-join`. */
export function joinBody(manifest: JoinManifest, files: readonly Blob[]): Blob {
	return new Blob([`${JSON.stringify(manifest)}\n`, ...files]);
}

const isSeconds = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** A manifest as it was sent, or null when it is not one. */
export function readManifest(text: string): JoinManifest | null {
	let value: Partial<JoinManifest> | null;
	try {
		value = JSON.parse(text);
	} catch {
		return null;
	}
	if (!value || !Array.isArray(value.parts) || value.parts.length < 2 || value.parts.length > MAX_JOIN_PARTS) return null;
	const parts = value.parts.map((part) => (part && Number.isSafeInteger(part.size) && part.size > 0 && isSeconds(part.start) && isSeconds(part.duration) && part.duration > 0
		? { size: part.size, start: part.start, duration: part.duration } : null));
	if (parts.includes(null) || !isSeconds(value.fps) || value.fps <= 0) return null;
	return { parts: parts as JoinManifest["parts"], fps: value.fps, realTime: value.realTime === true, playable: value.playable === true };
}
