// A clip's speed as agents write and read it: one rate, or the points of a speed ramp.
import { buildConstantRetime } from "@/retime/presets";
import { MAX_SPEED_POINTS, normalizeRetime, SPEED_EASINGS } from "@/retime/ramp";
import { MAX_RETIME_RATE, MIN_RETIME_RATE } from "@/retime/rate";
import type { RetimeConfig, SpeedEasing } from "@/timeline/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm/ticks";

/**
 * A point of a speed ramp: the clip plays at `rate` at second `at` of its media (as `trimStart`, not of the
 * timeline), and goes on to the next point's rate along `easing`.
 */
export type AgentSpeedPoint = { at: number; rate: number; easing?: SpeedEasing };

export type AgentSpeed = { speed?: number | AgentSpeedPoint[]; maintainPitch?: boolean; muteRamp?: boolean };

/** The speed `e` asks for (undefined without one); throws for one the editor cannot play. */
export function agentRetime(e: AgentSpeed & { agent_id?: string; name?: string }, type: string): RetimeConfig | undefined {
	const label = e.agent_id ?? e.name;
	if (e.speed === undefined) {
		if (e.maintainPitch !== undefined) throw new Error(`maintainPitch goes with speed (${label})`);
		if (e.muteRamp !== undefined) throw new Error(`muteRamp goes with a speed ramp (${label})`);
		return undefined;
	}
	if (type !== "video" && type !== "audio") throw new Error(`speed is for video and audio clips (${label})`);
	const playable = (rate: unknown) => typeof rate === "number" && rate >= MIN_RETIME_RATE && rate <= MAX_RETIME_RATE;
	if (e.maintainPitch !== undefined && typeof e.maintainPitch !== "boolean") throw new Error(`maintainPitch must be true or false (${label})`);
	if (e.muteRamp !== undefined && typeof e.muteRamp !== "boolean") throw new Error(`muteRamp must be true or false (${label})`);
	const maintainPitch = e.maintainPitch === true;
	if (!Array.isArray(e.speed)) {
		if (!playable(e.speed)) throw new Error(`speed must be within ${MIN_RETIME_RATE}..${MAX_RETIME_RATE}, or a list of points (${label})`);
		if (e.muteRamp !== undefined) throw new Error(`muteRamp goes with a speed ramp (${label})`);
		return buildConstantRetime({ rate: e.speed, maintainPitch });
	}
	if (e.speed.length < 2 || e.speed.length > MAX_SPEED_POINTS) throw new Error(`a speed ramp needs 2 to ${MAX_SPEED_POINTS} points (${label})`);
	for (const [index, point] of e.speed.entries()) {
		const which = `speed point ${index + 1}`;
		if (!point || typeof point !== "object") throw new Error(`${which} must be {at, rate, easing?} (${label})`);
		if (typeof point.at !== "number" || !Number.isFinite(point.at) || point.at < 0) throw new Error(`${which}: at is seconds of the media, 0 or more (${label})`);
		if (index > 0 && Math.round(point.at * TICKS_PER_SECOND) <= Math.round(e.speed[index - 1].at * TICKS_PER_SECOND)) throw new Error(`${which} must come after the one before it (${label})`);
		if (!playable(point.rate)) throw new Error(`${which}: rate must be within ${MIN_RETIME_RATE}..${MAX_RETIME_RATE} (${label})`);
		if (point.easing !== undefined && !SPEED_EASINGS.includes(point.easing)) throw new Error(`${which}: easing must be ${SPEED_EASINGS.join(", ")} (${label})`);
	}
	return normalizeRetime({
		rate: 1, maintainPitch, ...(e.muteRamp && { muteRamp: true }),
		points: e.speed.map(({ at, rate, easing }) => ({ time: Math.round(at * TICKS_PER_SECOND) as MediaTime, rate, ...(easing && { easing }) })),
	});
}

/** A clip's speed as an agent gives it: nothing at normal speed, its rate, or the points of its ramp. */
export function speedForAgent(retime: RetimeConfig | undefined): AgentSpeed {
	const points = retime?.points;
	if (!retime || (!points && retime.rate === 1)) return {};
	return {
		speed: points ? points.map(({ time, rate, easing }) => ({ at: time / TICKS_PER_SECOND, rate, ...(easing && { easing }) })) : retime.rate,
		...(retime.maintainPitch && { maintainPitch: true }),
		...(points && retime.muteRamp && { muteRamp: true }),
	};
}
