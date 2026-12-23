// A quick look at the timeline before it is exported (#1732), on its data only: no frame is drawn and no
// sound is decoded, so it runs as the Export panel opens. Each finding is advice with a place on the
// timeline; none stops the export. Offline media is listed first: the export itself then offers to leave it
// out. The same rules as the agent's review (agent/review-checks.ts), so both say the same about a timeline.
import { visibleRangeElements } from "@/agent/range-view-project";
import {
	audibleSounds,
	cutWordFindings,
	instanceKey,
	placeInstances,
	textFindings,
	type Instance,
	type ReviewMedia,
} from "@/agent/review-checks";
import { awaitingAnswer, awaitingUndo } from "@/timeline/bookmarks/review";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { trackGaps } from "@/timeline/track-gaps";
import { TICKS_PER_SECOND } from "@/wasm";

/**
 * One thing to look at before exporting. `at` is in seconds on the exported timeline; `elementId` is the clip on
 * that timeline (for a clip inside a compound clip, the compound clip).
 */
export type ExportCheck =
	| { kind: "offline" | "light"; at: number; elementId: string; name: string }
	| { kind: "gap"; at: number; to: number }
	/** Only sound from `at` to the end, `to`: a song longer than the clips. */
	| { kind: "empty-end"; at: number; to: number }
	| { kind: "cut-word"; at: number; elementId: string; word: string }
	| { kind: "review" | "rejected"; at: number; note: string }
	/** `over`: how many times too large the text is for the frame; left out when it would fit elsewhere. */
	| { kind: "text-outside" | "text-at-edge"; at: number; elementId: string; over?: number }
	/** `side`: where the app's buttons are that cover it. */
	| { kind: "text-under-buttons"; at: number; elementId: string; side: "bottom" | "top" | "right" };

export type ExportCheckKind = ExportCheck["kind"];

/** What can be wrong with only the sound: not a gap in the picture, nor where text sits. */
export const SOUND_CHECKS: ReadonlySet<ExportCheckKind> = new Set(["offline", "light", "cut-word", "review", "rejected"]);

/** Seconds of only sound at the end that are not worth a word: a song trimmed by hand to a frame or two past. */
const EMPTY_END_MIN = 0.1;

/** Moments sampled across each text clip: enough to see it sit outside the frame, few enough to stay quick. */
const TEXT_SAMPLES = [0.1, 0.5, 0.9];

/** The most of the frame's width or height a text takes without touching its edge. */
const TEXT_ROOM = 0.9;

/**
 * What to look at in `root` (the scene the export renders) before exporting it: clips whose media is offline,
 * online videos still in their light version, gaps on Main, an end with only sound, words cut at an edit, an agent's edits the person has not answered or rejected without them being
 * undone yet, and text outside the frame, at its edge, or (on a tall frame) where an
 * app's buttons sit. Offline and light media first, then by time.
 */
export function checkBeforeExport({
	root,
	scenes,
	assets,
	missing,
	canvas,
	measure,
	range,
}: {
	root: TScene;
	scenes: TScene[];
	/** The project's media: the editor's, or as the server reads it. */
	assets: readonly ReviewMedia[];
	/** Ids of the media that could not be read. */
	missing: ReadonlySet<string>;
	canvas: { width: number; height: number };
	/** Measures text; the browser's own measuring canvas when left out (tests give one). */
	measure?: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	/** Seconds of `root` to look at, such as the part a draft changed; the whole timeline when left out. */
	range?: { from: number; to: number };
}): ExportCheck[] {
	const duration = calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND;
	const from = Math.max(0, range?.from ?? 0), to = Math.min(duration, range?.to ?? duration);
	if (!(duration > 0) || !(to > from)) return [];
	const media: ReviewMedia[] = assets.map((asset) => ({ ...asset, present: !missing.has(asset.id) }));
	const byId = new Map(media.map((asset) => [asset.id, asset]));
	const instances: Instance[] = Array.from(visibleRangeElements(root, scenes, { from, to, rows: 1 }));

	// Of each file its first clip: one that could not be read, or whose full quality is not in yet.
	const offline: ExportCheck[] = [], light: ExportCheck[] = [];
	const named = new Set<string>();
	for (const { element, start, chain } of instances) {
		if (!("mediaId" in element) || named.has(element.mediaId)) continue;
		const isMissing = missing.has(element.mediaId);
		if (!isMissing && !byId.get(element.mediaId)?.light) continue;
		named.add(element.mediaId);
		(isMissing ? offline : light).push({ kind: isMissing ? "offline" : "light", at: start, elementId: chain[0]?.id ?? element.id, name: byId.get(element.mediaId)?.name ?? element.name });
	}

	const found: ExportCheck[] = trackGaps(root.tracks.main)
		.filter((gap) => gap.to > from * TICKS_PER_SECOND && gap.from < to * TICKS_PER_SECOND)
		.map((gap) => ({ kind: "gap", at: gap.from / TICKS_PER_SECOND, to: gap.to / TICKS_PER_SECOND }));
	// The picture ends before the video does: a song longer than the clips leaves the end with nothing to see.
	const pictureEnd = [root.tracks.main, ...root.tracks.overlay]
		.filter(({ hidden }) => !hidden)
		.flatMap(({ elements }): { startTime: number; duration: number; hidden?: boolean }[] => elements)
		.reduce((end, element) => (element.hidden ? end : Math.max(end, element.startTime + element.duration)), 0) / TICKS_PER_SECOND;
	if (pictureEnd > 0 && duration - pictureEnd > EMPTY_END_MIN && to > pictureEnd) found.push({ kind: "empty-end", at: pictureEnd, to: duration });

	for (const note of root.bookmarks) {
		const time = note.time / TICKS_PER_SECOND;
		if (range && (time < from || time > to)) continue;
		if (awaitingAnswer(note)) found.push({ kind: awaitingUndo(note) ? "rejected" : "review", at: Math.min(note.time / TICKS_PER_SECOND, duration), note: note.note ?? "" });
	}

	const sounds = audibleSounds(root, scenes, media, from, to);
	const byKey = new Map(instances.map((item) => [instanceKey(item), item]));
	for (const cut of cutWordFindings(sounds, byId, byKey, from, to)) {
		if (cut.severity !== "warning") continue;
		// The heard clip's key names its compound clips first (instanceKey).
		const top = String(cut.values.instance ?? cut.elementIds[0] ?? "").split("/")[0];
		found.push({ kind: "cut-word", at: cut.from, elementId: top, word: String(cut.values.word ?? "") });
	}

	const place = placeInstances(canvas, byId, measure);
	for (const item of instances) {
		if (item.element.type !== "text" || !String(item.element.params.content ?? "").trim()) continue;
		const samples = TEXT_SAMPLES.flatMap((share) => place(item, item.start + (item.end - item.start) * share) ?? []);
		// Only where it sits: its size and reading time are for the agent's fuller review.
		for (const text of textFindings(samples, canvas, item.start, item.end, item.element.id, "", true)) {
			const base = { at: item.start, elementId: item.chain[0]?.id ?? item.element.id };
			if (text.kind === "text-at-edge") {
				const over = Math.max(Number(text.values.boundsWidth) / canvas.width, Number(text.values.boundsHeight) / canvas.height) / TEXT_ROOM;
				found.push({ ...base, kind: Number(text.values.margin) < 0 ? "text-outside" : "text-at-edge", ...(over > 1 && { over }) });
			} else if (text.kind === "text-in-app-overlay") {
				found.push({ ...base, kind: "text-under-buttons", side: text.values.side as "bottom" | "top" | "right" });
			}
		}
	}
	return [...offline, ...light, ...found.sort((a, b) => a.at - b.at)];
}
