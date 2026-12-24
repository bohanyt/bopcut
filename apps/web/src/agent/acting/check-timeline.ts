// The checks of check.ts on a saved timeline: its 3D scenes with characters in them, whoever made them, with the texts that
// lie over them. Each line has its seconds on that timeline.
import { promises as fs } from "node:fs";
import { storedMediaFile } from "@/services/storage/server/files";
import type { TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { placeInstances } from "../review-checks";
import { checkScene, type Model, type Over, type Problem, readModel, readSurface } from "./check";
import { type Clip, contentOf } from "./kept";

/** Lines at most. */
export const ACTING_LINES = 8;
/** A larger file is not looked at, in bytes. */
const LARGEST = 80 * 1024 * 1024;
/** The models looked at last, by their file as it is now. */
const known = new Map<string, Model | null>();

async function modelOf(projectId: string, mediaId: string): Promise<Model | null> {
	const stored = await storedMediaFile(projectId, mediaId).catch(() => null), info = stored && await fs.stat(stored.file).catch(() => null);
	if (!stored || !info || info.size > LARGEST) return null;
	const key = `${stored.file} ${info.size} ${info.mtimeMs}`;
	if (!known.has(key)) {
		let model: Model | null = null;
		try { const glb = new Uint8Array(await fs.readFile(stored.file)); model = readModel(glb); model = readSurface(glb, model); } catch { /* No GLB, or a broken one: the editor says so. */ }
		if (known.size >= 60) known.delete(known.keys().next().value!);
		known.set(key, model);
	}
	return known.get(key)!;
}

const seconds = (value: number) => Math.round(value * 100) / 100;
const lineOf = ({ from, to, says, unseen, look }: Problem, times: number) => `${seconds(from)}${to - from > 0.05 ? `–${seconds(to)}` : ""} s: ${says}${unseen ? " (no camera sees it)" : ""}.${times > 1 ? ` (${times} times)` : ""}${look && !unseen ? ` See it: get_frames ${JSON.stringify({ times: [seconds(look.at)], area: look.area })}` : ""}`;

/** What no camera sees matters least. */
const first = (a: Problem, b: Problem) => Number(a.unseen ?? false) - Number(b.unseen ?? false);
/** What an animator would see in the 3D scenes between `from` and `to`, the longest first when there is too much; what no camera sees comes last. */
export async function actingLines({ projectId, scene, scenes, canvas, from = 0, to = Number.POSITIVE_INFINITY, measure, signal }: {
	projectId: string; scene: TScene; scenes: readonly TScene[]; canvas: { width: number; height: number }; from?: number; to?: number; measure?: CanvasRenderingContext2D; signal: AbortSignal;
}): Promise<string[]> {
	const { clips } = contentOf(scene.tracks), start = (clip: Clip) => clip.startTime / TICKS_PER_SECOND, end = (clip: Clip) => start(clip) + clip.duration / TICKS_PER_SECOND;
	/** Each 3D scene, with where its own second 0 is on the timeline, and the part that is seen. */
	const shown = [
		...(scene.space === "3d" ? [{ clips, zero: 0, from: 0, to: Math.max(0, ...clips.map(end)) }] : []),
		...clips.flatMap((clip) => {
			const inside = clip.sceneId && !clip.hidden && !clip.retime ? scenes.find(({ id }) => id === clip.sceneId) : undefined;
			return inside?.space === "3d" ? [{ clips: contentOf(inside.tracks).clips, zero: start(clip) - clip.trimStart / TICKS_PER_SECOND, from: start(clip), to: end(clip) }] : [];
		}),
	].filter((each) => each.to > from && each.from < to);
	if (!shown.length) return [];
	const place = placeInstances(canvas, new Map(), measure);
	const texts = [scene.tracks.main, ...scene.tracks.overlay].flatMap((track): (Over)[] => ("hidden" in track && track.hidden ? [] : track.elements.flatMap((element) => {
		if (element.type !== "text" || ("hidden" in element && element.hidden)) return [];
		const at = element.startTime / TICKS_PER_SECOND, length = element.duration / TICKS_PER_SECOND, box = place({ element, chain: [], scenes: [scene] } as never, at + length / 2);
		if (!box || box.opacity < 0.1) return [];
		const { x, y, w, h } = box.bounds, [across, down] = [canvas.width / 2, canvas.height / 2];
		return [{ name: element.name, from: at, to: at + length, x: (x + w / 2) / across - 1, y: (y + h / 2) / down - 1, wide: w / across, high: h / down }];
	})));
	const found: Problem[] = [];
	for (const each of shown) {
		signal.throwIfAborted();
		const models = new Map<string, Model>();
		for (const mediaId of new Set(each.clips.flatMap((clip) => (clip.mediaId && !clip.hidden ? [clip.mediaId] : [])))) {
			const model = await modelOf(projectId, mediaId);
			if (model) models.set(mediaId, model);
		}
		if (![...models.values()].some(({ acts }) => acts)) continue;
		const over = texts.map((text) => ({ ...text, from: text.from - each.zero, to: text.to - each.zero }));
		for (const problem of checkScene({ clips: each.clips, models, canvas, length: each.to - each.zero, over })) {
			const [a, b] = [problem.from + each.zero, problem.to + each.zero];
			if (b >= Math.max(from, each.from) && a <= Math.min(to, each.to)) { const at = problem.look && problem.look.at + each.zero; found.push({ ...problem, from: Math.max(a, each.from), to: b, ...(problem.look && { look: at! >= each.from && at! < each.to ? { ...problem.look, at: at! } : undefined }) }); }
		}
	}
	// The same thing again and again is told once, with how often.
	const told = new Map<string, Problem & { times: number }>();
	for (const problem of found) {
		const key = problem.says.replace(/[\d.]+/g, "0"), was = told.get(key);
		if (was) { was.times++; if (!problem.unseen) delete was.unseen; } else told.set(key, { ...problem, times: 1 });
	}
	const list = [...told.values()], most = list.length > ACTING_LINES ? [...list].sort((a, b) => first(a, b) || b.to - b.from - (a.to - a.from)).slice(0, ACTING_LINES).sort((a, b) => a.from - b.from) : list;
	most.sort(first);
	return most.map(({ times, ...problem }) => lineOf(problem, times));
}
