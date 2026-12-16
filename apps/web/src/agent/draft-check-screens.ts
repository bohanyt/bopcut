import { isController } from "@/attach/controller";
import type { TScene } from "@/timeline";
import { transitionPart } from "./draft-check";
import { visibleRangeElements } from "./range-view-project";
import { instanceKey, instancePlacer, type Instance } from "./review-timeline";
import { blankFlatShare, readability, screenFlatShare, type Cover, type TextLine } from "./screen-text";

/** What one sampled source frame holds: how flat it is, its mean level, and its text lines when it is a screen. */
export type ScreenRead = { flat: number; level: number; lines: TextLine[] };
type Address = { trackId: string; id: string; path?: string[]; agentId?: string };
export type ScreenFinding = {
	kind: "small-text" | "clipped-text" | "under-cover" | "blank-screen";
	at?: number; lines?: number; textHeight?: number; threshold?: number;
	edges?: ("left" | "right" | "top" | "bottom")[]; coveredBy?: Address[]; seconds?: number;
};
export type ScreenOptions = { textHeight: number; blankSeconds: number };

const rounded = (value: number) => Number(value.toFixed(6));
const coverTypes = new Set(["video", "image", "text", "sticker", "graphic"]);
const addressOf = (item: Instance): Address => ({ trackId: item.track.id, id: item.element.id,
	...(item.chain.length && { path: item.chain.map((part) => part.id) }), ...(item.element.agentId && { agentId: item.element.agentId }) });

/**
 * Readability of the shots of a range, from their sampled frames: each frame's lines placed where the clip
 * shows them at that moment (through compounds), under the layers above it then.
 */
export function screenChecks({ root, scenes, from, to, canvas, media, options }: {
	root: TScene; scenes: TScene[]; from: number; to: number; canvas: { width: number; height: number };
	media: { id: string; width?: number; height?: number }[]; options: ScreenOptions;
}) {
	const instances = Array.from(visibleRangeElements(root, scenes, { from, to, rows: 1 }));
	const index = new Map(instances.map((item, i) => [instanceKey(item), i]));
	const place = instancePlacer(canvas, new Map(media.map((asset) => [asset.id, asset])));
	/** Layers drawn over instance `i` at `at`, at least nine tenths opaque and upright. */
	const coversAt = (i: number, at: number): (Cover & { address: Address })[] => {
		const ancestors = new Set(instances[i].chain.map((part) => part.id));
		const covers: (Cover & { address: Address })[] = [];
		for (let j = 0; j < i; j++) {
			const other = instances[j];
			if (!coverTypes.has(other.element.type) || isController(other.element) || ancestors.has(other.element.id) || transitionPart(other.element)) continue;
			if (at < other.start || at >= other.end) continue;
			const placed = place(other, at);
			if (!placed || placed.opacity < 0.9 || placed.rotated) continue;
			covers.push({ rect: placed.bounds, id: String(j), address: addressOf(other) });
		}
		return covers;
	};
	/**
	 * Findings for one shot (`address` of its clip, `times` its sampled root times, `reads` its frames there).
	 * `video` is false for a still image, which is never called blank: a plain card is a choice.
	 */
	return ({ address, from: shotFrom, to: shotTo, times, reads, video }: {
		address: Address; from: number; to: number; times: number[]; reads: ScreenRead[]; video: boolean;
	}): ScreenFinding[] => {
		const i = index.get([...(address.path ?? []), address.id].join("/"));
		if (i === undefined || reads.length !== times.length) return [];
		const findings: ScreenFinding[] = [];
		const looks = times.map((at, n) => {
			const placed = place(instances[i], at);
			if (!placed || placed.rotated || placed.mirrored || placed.opacity < 0.5) return null;
			const covers = coversAt(i, at);
			const read = reads[n];
			const lines = read.flat >= screenFlatShare ? read.lines : [];
			return { at, covers, placed, result: readability({ lines, placed: placed.bounds, covers, canvas, minTextHeight: options.textHeight }) };
		});
		const small = looks.filter((look) => look?.result.small);
		if (small.length >= Math.min(2, looks.length)) {
			const best = small.reduce((a, b) => (b!.result.textHeight! > a!.result.textHeight! ? b : a))!;
			findings.push({ kind: "small-text", at: rounded(small[0]!.at), lines: Math.max(...small.map((look) => look!.result.measured)),
				textHeight: rounded(best.result.textHeight!), threshold: options.textHeight });
		}
		const clipped = looks.filter((look) => look?.result.clipped.length);
		if (clipped.length) {
			const edges = new Set(clipped.flatMap((look) => look!.result.clipped.flatMap((line) => line.edges)));
			findings.push({ kind: "clipped-text", at: rounded(clipped[0]!.at), lines: Math.max(...clipped.map((look) => look!.result.clipped.length)),
				edges: (["left", "right", "top", "bottom"] as const).filter((edge) => edges.has(edge)) });
		}
		const covered = looks.filter((look) => look?.result.covered.length);
		if (covered.length) {
			const most = covered.reduce((a, b) => (b!.result.covered.length > a!.result.covered.length ? b : a))!;
			const by = new Set(most.result.covered.map((line) => line.by));
			findings.push({ kind: "under-cover", at: rounded(most.at), lines: most.result.covered.length,
				coveredBy: most.covers.filter((cover) => by.has(cover.id)).map((cover) => cover.address) });
		}
		// A blank or loading screen (no text, a spinner at most) held for the whole shot, with nothing drawn over most of it.
		const levels = reads.map((read) => read.level);
		const shown = looks.every((look) => look && !look.covers.some((cover) =>
			cover.rect.w * cover.rect.h >= 0.5 * canvas.width * canvas.height && instances[Number(cover.id)].element.type !== "text"));
		if (video && shown && shotTo - shotFrom >= options.blankSeconds && reads.every((read) => read.flat >= blankFlatShare && !read.lines.length) &&
			Math.max(...levels) - Math.min(...levels) <= 8) {
			findings.push({ kind: "blank-screen", seconds: rounded(shotTo - shotFrom) });
		}
		return findings;
	};
}
