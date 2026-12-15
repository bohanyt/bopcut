// Where a model's own animations are at a moment of its clip. The clip's time counts from the start of
// its source, so the second part of a split goes on where the first stopped; it plays at a speed from a
// start, and past each animation's end that animation holds its last frame, starts again or plays back.
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import type { Model3dLoop, Model3dState } from "./state";

/** Seconds into a model clip's source: its trim start plus its local time, both in ticks. */
export function modelSourceSeconds(localTime: number, trimStart: number): number {
	return (localTime + trimStart) / TICKS_PER_SECOND;
}

/** Seconds into the file's animation at `seconds` into the clip's source, before any animation's end. */
export function animationClock(state: Pick<Model3dState, "animation" | "speed" | "start">, seconds: number): number {
	return state.animation === "play" ? state.start + Math.max(0, seconds) * state.speed : state.start;
}

/** Where an animation `duration` seconds long is at `clock`: held at its end, started again, or played back. */
export function animationTimeAt(clock: number, duration: number, loop: Model3dLoop): number {
	if (!(duration > 0)) return 0;
	const time = Math.max(0, clock);
	if (loop === "once") return Math.min(time, duration);
	if (loop === "loop") return time % duration;
	const phase = time % (2 * duration);
	return phase > duration ? 2 * duration - phase : phase;
}
