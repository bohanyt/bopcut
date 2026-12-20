// A 3D scene or model that starts without a pause: while the timeline plays, the next one is got ready before
// the playhead is there, a little after each frame that is on screen.
import type { AnyBaseNode } from "@/services/renderer/nodes/base-node";
import { type SceneStart, startingScenes } from "@/services/renderer/resolve";
import { TICKS_PER_SECOND } from "@/wasm";

/** How long before it starts: reading a dozen models takes about five seconds, and frames may come slowly. */
const AHEAD_TICKS = 10 * TICKS_PER_SECOND;
/** How often the next ones are looked up. */
const LOOK_TICKS = TICKS_PER_SECOND / 2;
/** No more steps are begun in a frame after this many milliseconds. */
const FRAME_SHARE = 12;

/** Answers the steps that get a scene ready (true: the next has to wait a while); null when there is nothing to do. */
type Ready = (start: SceneStart, signal: AbortSignal) => Promise<Iterator<boolean> | null>;
type Work = { start: SceneStart; abort: AbortController; steps?: Iterator<boolean> };

/** For one renderer and project. Call `drawn` for each frame that plays, once it is on screen, and `stop` when it no longer plays. */
export function createPlaybackScenes(ready: Ready, now = () => performance.now()) {
	let looked: { tree: AnyBaseNode; from: number; until: number } | null = null;
	let next: SceneStart[] = [];
	let work: Work | null = null;
	/** By key: a new tree comes with every edit, and with each thumbnail that gets there. */
	const done = new Set<string>();
	const finish = ({ key }: SceneStart) => {
		done.add(key);
		work = null;
	};
	const begin = (start: SceneStart) => {
		const mine: Work = { start, abort: new AbortController() };
		work = mine;
		void ready(start, mine.abort.signal).then(
			(steps) => {
				if (work !== mine) return;
				if (steps) mine.steps = steps;
				else finish(start);
			},
			// Its own frame reads it again, and says what is wrong.
			() => { if (work === mine) finish(start); },
		);
	};
	const drop = () => {
		work?.abort.abort();
		work = null;
	};

	return {
		drawn({ tree, time, rate }: { tree: AnyBaseNode; time: number; rate: number }): void {
			if (looked?.tree !== tree || time < looked.from || time >= looked.until) {
				next = rate > 0 ? startingScenes(tree, time, time + AHEAD_TICKS * rate) : [];
				looked = { tree, from: time, until: time + LOOK_TICKS * Math.abs(rate) };
				// Once the playhead is there, or went elsewhere, the rest is for the scene's own frame.
				if (work && !next.some(({ key }) => key === work!.start.key)) drop();
			}
			if (!work) {
				const start = next.find(({ at, key }) => at > time && !done.has(key));
				if (start) begin(start);
				return;
			}
			const { start, steps } = work;
			if (!steps) return;
			try {
				const until = now() + FRAME_SHARE;
				do {
					const { done, value } = steps.next();
					if (done) return finish(start);
					if (value) return;
				} while (now() < until);
			} catch {
				finish(start);
			}
		},

		stop(): void {
			looked = null;
			drop();
		},
	};
}
