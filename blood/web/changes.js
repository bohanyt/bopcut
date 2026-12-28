// Which parts of the film are different from an earlier version of the project.

/** Ticks a second. */
const SECOND = 120000;

/** The clips of a scene by their id: where each is, and the rest of it as text. */
function clipsOf({ tracks }) {
	const out = new Map();
	for (const { id: track, elements } of [...(tracks.overlay ?? []), tracks.main, ...(tracks.audio ?? [])])
		for (const { id, startTime: from, duration, agentId: _a, humanFields: _h, ...rest } of elements ?? [])
			out.set(id, { from, to: from + duration, place: `${track} ${from}`, rest: JSON.stringify([duration, rest]) });
	return out;
}

/**
 * The parts of the film that are different: `{ scene, parts }`, each part as from and to in ticks. `first` is the scene
 * to look in before the others. Clips that only moved count when nothing else changed. Null when no clip did.
 */
export function partsBetween(before, now, first) {
	const old = new Map(before.scenes.map((scene) => [scene.id, clipsOf(scene)]));
	const found = now.scenes.map(({ id, ...scene }) => {
		const were = old.get(id) ?? new Map();
		const are = clipsOf(scene);
		const changed = [];
		const moved = [];
		for (const [clip, { from, to, place, rest }] of are) {
			const was = were.get(clip);
			if (was?.rest !== rest) changed.push([from, to]);
			else if (was.place !== place) moved.push([from, to]);
		}
		// Where one is gone, a little of what is there now.
		for (const [clip, { from }] of were) if (!are.has(clip)) changed.push([Math.max(0, from - SECOND / 2), from + SECOND / 2]);
		return { id, changed, moved };
	});
	const isFirst = (one) => (one.id === first ? 0 : 1);
	found.sort((a, b) => isFirst(a) - isFirst(b));
	for (const which of ["changed", "moved"]) {
		const scene = found.find((one) => one[which].length);
		if (!scene) continue;
		const parts = [];
		for (const [from, to] of scene[which].sort(([a], [b]) => a - b)) {
			const last = parts.at(-1);
			// Parts with little between them play as one.
			if (last && from - last[1] <= SECOND) last[1] = Math.max(last[1], to);
			else parts.push([from, to]);
		}
		return { scene: scene.id, parts };
	}
	return null;
}
