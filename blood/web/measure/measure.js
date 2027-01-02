// Measures the pictures of a file in a worker, beside the page: where the scenes change, which way a point goes, how the
// camera shakes. Our own arithmetic, nothing to download. README.md says what goes in and what comes out.

/** One job in a worker of its own. It ends with its answer, with what went wrong, or when `signal` says so. */
function job(kind, address, { progress, signal, ...wishes }, file = "./worker.js") {
	return new Promise((done, fail) => {
		if (signal?.aborted) return fail(signal.reason);
		const worker = new Worker(new URL(file, import.meta.url), { type: "module" });
		const over = (end, what) => {
			worker.terminate();
			signal?.removeEventListener("abort", stopped);
			end(what);
		};
		const stopped = () => over(fail, signal.reason);
		signal?.addEventListener("abort", stopped);
		worker.onmessage = ({ data }) => {
			if (data.share !== undefined) progress?.(data.share);
			else if (data.error !== undefined) over(fail, Error(data.error));
			else over(done, data.answer);
		};
		worker.onerror = (e) => over(fail, Error(e.message || "The measuring could not start."));
		// A worker has no import map: the page tells it where the reader of media files is.
		worker.postMessage({ kind, address: new URL(address, document.baseURI).href, reader: import.meta.resolve("mediabunny"), wishes });
	});
}

/** Where the scenes of a file change: `{ cuts: [{ time, sure, lasts }] }`. With `faint` also what is hardly one. */
export const findCuts = (address, wishes = {}) => job("cuts", address, wishes);

/** The scene changes as `moments.shots` takes them back in `cuts`: `[time, sure, lasts]`. */
export const cutsOf = ({ cuts }) => cuts.map(({ time, sure, lasts }) => [time, sure, lasts].map((n) => Math.round(n * 1000) / 1000));

/** The way of a point or a box, both ways from the moment it is picked at: `{ points, lost }`. */
export const follow = (address, wishes) => job("follow", address, wishes);

/** How the picture moved from each frame to the next: `{ steps }`. */
export const measureShake = (address, wishes = {}) => job("shake", address, wishes);

/** What a part of a video shows most of the time, for a box over somebody who goes by: `{ picture, isSteady }`, a PNG and whether the camera stood still. */
export const findBehind = (address, wishes = {}) => job("behind", address, wishes, "./behind-worker.js");

/** The points as `place.follow` takes them back in `path`: `[time, x, y, size, turn]`, or `[time]` where it is not seen. */
export const pathOf = ({ points }) => points.map(({ time, x, y, size, turn, seen }) => (seen ? [time, x, y, size, turn].map((n, i) => Number(n.toFixed(i === 4 ? 3 : 5))) : [Number(time.toFixed(5))]));

/**
 * The steps as `place.stabilize` takes them back in `shake`: `[time, x, y, turn, scale]`, or `[time]` where nobody knows
 * how the picture moved, as at a scene change.
 */
export const shakeOf = ({ steps }) => steps.map(({ time, x, y, turn, scale, sure }, i) => (i === 0 || sure > 0 ? [time, x, y, turn, scale].map((n, k) => Number(n.toFixed(k === 3 ? 4 : 6))) : [Number(time.toFixed(6))]));
