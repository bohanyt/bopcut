// Made-up projects for the checks. No real projects or media.

const STAMP = "2026-01-02T03:04:05.678Z";

/** One clip on the main track, as the editor writes it. */
export const clip = (i) => ({
	id: `c${i}`,
	type: "video",
	mediaId: `m${i % 7}`,
	name: `clip ${i}`,
	startTime: i * 120000,
	duration: 120000,
	trimStart: 0,
	trimEnd: 0,
	sourceDuration: 600000,
	params: { "transform.positionX": 0, opacity: 1, volume: 0 },
});

/** The text of a project file with `clips` clips on its main track. */
export function makeProject(clips = 3, make = clip) {
	return JSON.stringify({
		version: 31,
		metadata: {
			id: "p-made-up",
			name: "Made up",
			duration: clips * 120000,
			createdAt: STAMP,
			updatedAt: STAMP,
		},
		scenes: [
			{
				id: "s",
				name: "Main",
				isMain: true,
				tracks: {
					overlay: [],
					main: {
						id: "t",
						name: "Main",
						type: "video",
						muted: false,
						hidden: false,
						elements: Array.from({ length: clips }, (_, i) => make(i)),
					},
					audio: [],
				},
				bookmarks: [],
				createdAt: STAMP,
				updatedAt: STAMP,
			},
		],
		currentSceneId: "s",
		settings: {
			fps: { numerator: 30, denominator: 1 },
			canvasSize: { width: 1920, height: 1080 },
		},
	});
}

/** A clip with as much on it as a worked-on clip of a real project has: about 1.6 KB. */
export function fullClip(i) {
	const params = { "transform.positionX": 0, opacity: 1, volume: 0 };
	for (const part of ["color", "crop", "shadow", "stroke", "glow", "curve"])
		for (const side of ["a", "b", "c", "d", "e"]) params[`${part}.${side}`] = (i % 17) / 16;
	return {
		...clip(i),
		params,
		effects: [1, 2, 3].map((n) => ({
			id: `e${i}-${n}`,
			type: n === 1 ? "blur" : "lut",
			params: { intensity: n * 4, mix: 0.5, look: `look number ${n} of clip ${i}` },
			enabled: true,
		})),
		animations: {
			"transform.scale": {
				keys: [0, 1, 2, 3].map((n) => ({ id: `k${i}-${n}`, time: n * 30000, value: 1 + n / 10 })),
			},
		},
	};
}

/** A project file of at least `bytes` bytes, of clips as full as real ones. */
export function makeProjectOfSize(bytes) {
	const one = JSON.stringify(fullClip(100000)).length + 1;
	return makeProject(Math.ceil(bytes / one), fullClip);
}

export const rename = (id, to) => ({
	do: "setClip",
	scene: "s",
	id,
	set: "name",
	to,
});

/** A small random number generator with a seed, so that a failing round can be run again. */
export function random(seed) {
	let state = seed >>> 0 || 1;
	const next = () => {
		state ^= state << 13;
		state >>>= 0;
		state ^= state >>> 17;
		state ^= state << 5;
		state >>>= 0;
		return state / 4294967296;
	};
	next.below = (n) => Math.floor(next() * n);
	next.pick = (list) => list[next.below(list.length)];
	return next;
}
