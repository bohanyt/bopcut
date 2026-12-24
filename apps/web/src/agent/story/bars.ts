// The black bars that are in the picture of a video, as of a film in a wider shape or a phone's video in a wide frame.
import { runHeavyTool } from "@/retrieval/process";
import { type Runner, toolsFromEnv } from "@/retrieval/server";
import type { Framing } from "./plan";

type Size = { width: number; height: number };
/** Seconds that are looked at, and the least a bar takes of the picture, in percent. */
const LOOKED = 3, LEAST = 3;

/** The bars, in percent of each side, from what ffmpeg's cropdetect says of the last frame (it adds up what is seen in all of them). A dark side of a scene is no bar: bars are as wide on both sides. */
export function barsIn(log: string, { width, height }: Size): NonNullable<Framing["crop"]> {
	const last = (key: string) => { const all = [...log.matchAll(new RegExp(`lavfi\\.cropdetect\\.${key}=(-?\\d+)`, "g"))]; return all.length ? Number(all[all.length - 1][1]) : Number.NaN; };
	const both = (from: number, to: number, size: number): number => {
		const [before, after] = [(from / size) * 100, ((size - 1 - to) / size) * 100];
		// A pixel or two more, as their edge is often soft.
		return before >= LEAST && after >= LEAST && Math.abs(before - after) < 2 ? Math.round((Math.max(before, after) + 0.3) * 10) / 10 : 0;
	};
	const high = both(last("y1"), last("y2"), height), wide = both(last("x1"), last("x2"), width);
	return { ...(high && { top: high, bottom: high }), ...(wide && { left: wide, right: wide }) };
}

export async function barsOf(file: string, size: Size, from: number, { signal, filesRoot, runner = runHeavyTool }: { signal: AbortSignal; filesRoot: string; runner?: Runner }): Promise<NonNullable<Framing["crop"]>> {
	const [exe, ...args] = toolsFromEnv().ffmpeg;
	const { stdout } = await runner(exe, [...args, "-v", "error", "-ss", from.toFixed(3), "-t", String(LOOKED), "-i", file, "-an", "-vf", "fps=2,cropdetect=limit=20:round=2:reset=0,metadata=print:file=-", "-f", "null", "-"], signal, filesRoot);
	return barsIn(stdout, size);
}

/** Both cut off: the larger of the two on each side. */
export const cropOf = (one: NonNullable<Framing["crop"]>, other: NonNullable<Framing["crop"]> = {}): NonNullable<Framing["crop"]> =>
	Object.fromEntries((["top", "bottom", "left", "right"] as const).flatMap((side) => { const cut = Math.max(one[side] ?? 0, other[side] ?? 0); return cut ? [[side, cut]] : []; }));
