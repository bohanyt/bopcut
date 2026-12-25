import {
	Command,
	createElementSelectionResult,
	type CommandResult,
} from "@/commands/base-command";
import { attachmentOfCopy, elementsById } from "@/attach/follow";
import { animationsOfCopy } from "@/timeline/property-follow";
import { EditorCore } from "@/core";
import type { SceneTracks, TScene, TimelineElement, TimelineTrack, TrackType } from "@/timeline";
import type { ElementClipboardItem } from "@/clipboard";
import type { RippleScope } from "@/ripple";
import { generateUUID } from "@/utils/id";
import {
	applyPlacement,
	resolveTrackPlacement,
	enforceMainTrackStart,
	type PlacementResult,
	type PlacementTimeSpan,
} from "@/timeline/placement";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { cloneAnimations } from "@/animation";
import {
	collectCompoundScenes,
	deepCopyCompoundElements,
} from "@/timeline/compound";
import {
	applyCopiedScenes,
	removeCopiedScenes,
} from "@/commands/timeline/element/copied-scenes";
import { sameEffects, trackAudioFx, withTrackEffects } from "@/media/track-sound";
import type { ParamValues } from "@/params";
import {
	addMediaTime,
	type MediaTime,
	maxMediaTime,
	mediaTime,
	subMediaTime,
	ZERO_MEDIA_TIME,
} from "@/wasm";

export class PasteCommand extends Command {
	override readonly label = "history.paste" as const;
	private savedState: SceneTracks | null = null;
	private pastedElements: { trackId: string; elementId: string }[] = [];
	private readonly time: MediaTime;
	private readonly clipboardItems: ElementClipboardItem[];
	private readonly scenes: TScene[];
	/** First result, replayed on redo so element, track, and nested scene ids stay the same. */
	private result: { tracks: SceneTracks; scenes: TScene[] } | null = null;

	constructor({
		time,
		clipboardItems,
		scenes = [],
	}: {
		time: MediaTime;
		clipboardItems: ElementClipboardItem[];
		/** Nested scenes of copied compound clips (each paste deep-copies them). */
		scenes?: TScene[];
	}) {
		super();
		this.time = time;
		this.clipboardItems = clipboardItems;
		this.scenes = scenes;
	}

	execute({ ripple }: { ripple?: RippleScope } = {}): CommandResult | undefined {
		if (this.clipboardItems.length === 0) return undefined;

		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;
		if (this.result) {
			applyCopiedScenes({ ...this.result });
			return this.pastedElements.length > 0
				? createElementSelectionResult(this.pastedElements)
				: undefined;
		}
		this.result = this.pasteAt(this.savedState, this.time);
		// With the gaps on Main closed, clips pasted after its end go right at it: what was copied with them goes there too.
		const past = ripple === "main" ? this.pastMainsEnd(this.savedState, this.result.tracks) : 0;
		if (past > 0) this.result = this.pasteAt(this.savedState, maxMediaTime({ a: ZERO_MEDIA_TIME, b: subMediaTime({ a: this.time, b: mediaTime({ ticks: past }) }) }));
		applyCopiedScenes({ ...this.result });

		if (this.pastedElements.length > 0) {
			return createElementSelectionResult(this.pastedElements);
		}
		return undefined;
	}

	/** How long after everything on Main the first of the clips pasted there starts (ticks). */
	private pastMainsEnd(before: SceneTracks, { main }: SceneTracks): number {
		if (main.locked) return 0;
		const pasted = new Set(this.pastedElements.map(({ elementId }) => elementId));
		const starts = main.elements.flatMap(({ id, startTime }) => (pasted.has(id) ? [startTime as number] : []));
		if (starts.length === 0) return 0;
		return Math.min(...starts) - Math.max(0, ...before.main.elements.map(({ startTime, duration }) => startTime + duration));
	}

	/** The tracks with a copy of the clips from `time` on, and the nested scenes made for it. */
	private pasteAt(before: SceneTracks, time: MediaTime): { tracks: SceneTracks; scenes: TScene[] } {
		const editor = EditorCore.getInstance();
		this.pastedElements = [];

		// A transition copied with its clip does not decide where the paste starts: the clip does, so
		// the cut into it lands at the paste time.
		const anchors = this.clipboardItems.filter((item) => !leadsIntoCopiedClip(item, this.clipboardItems));
		const minStart = (anchors.length ? anchors : this.clipboardItems).reduce(
			(earliestStartTime, item) =>
				item.element.startTime < earliestStartTime
					? item.element.startTime
					: earliestStartTime,
			(anchors[0] ?? this.clipboardItems[0]).element.startTime,
		);

		let updatedTracks = before;
		const itemsByTrackId = groupClipboardItemsByTrackId({
			clipboardItems: this.clipboardItems,
		});
		// Pasted compound clips get their own copy of their nested scenes (one copy pass, so
		// clips that shared a scene still share its copy). Pieces of a multicam clip that is here stay its pieces.
		const deepCopy = deepCopyCompoundElements({
			elements: buildPastedElements({
				items: this.clipboardItems,
				minStart,
				time,
			}),
			// The copy-time snapshot wins over the current scenes.
			sourceScenes: [...editor.scenes.getScenes(), ...this.scenes],
			into: { tracks: before, scenes: editor.scenes.getScenes() },
		});
		const pastedElements = linkPastedTransitions({ items: this.clipboardItems, pasted: deepCopy.elements, there: elementsById(before) });
		const pastedByItem = new Map(
			this.clipboardItems.map((item, index) => [item, pastedElements[index]]),
		);
		const placed: TimelineElement[] = [];
		const targetTrackIds = new Map<string, string>();
		// Layers are placed from the bottom up, each at or above the previous one, so the pasted
		// clips cover each other as their sources do.
		const groups = [...itemsByTrackId].sort(
			([, a], [, b]) => a[0].layer - b[0].layer,
		);
		let maxTrackIndex = Infinity;

		for (const [trackId, items] of groups) {
			const elementsToAdd = items.flatMap((item) => {
				const element = pastedByItem.get(item);
				return element ? [element] : [];
			});

			if (elementsToAdd.length === 0) {
				continue;
			}

			const trackType = items[0].trackType;
			const sourceTrackIndex = [
				...updatedTracks.overlay,
				updatedTracks.main,
				...updatedTracks.audio,
			].findIndex((track) => track.id === trackId);
			const placementResult = resolveLayerPlacement({
				tracks: updatedTracks,
				trackType,
				timeSpans: elementsToAdd.map((element) => ({
					startTime: element.startTime,
					duration: element.duration,
				})),
				layer: items[0].layer,
				trackFx: items[0].trackFx,
				sourceTrackIndex,
				maxTrackIndex: trackType === "audio" ? Infinity : maxTrackIndex,
			});
			if (!placementResult) continue;
			const applied = applyPlacement({
				tracks: updatedTracks,
				placementResult,
				elements: elementsToAdd,
			});
			if (!applied) {
				continue;
			}

			updatedTracks = placementResult.kind === "newTrack"
				? withTrackEffects(applied.updatedTracks, applied.targetTrackId, items[0].trackFx)
				: applied.updatedTracks;
			placed.push(...elementsToAdd);

			if (trackType !== "audio") {
				maxTrackIndex = [...updatedTracks.overlay, updatedTracks.main].findIndex(
					(track) => track.id === applied.targetTrackId,
				);
			}
			for (const element of elementsToAdd) {
				targetTrackIds.set(element.id, applied.targetTrackId);
			}
		}
		// The selection keeps the order of the copied clips.
		for (const element of deepCopy.elements) {
			const trackId = targetTrackIds.get(element.id);
			if (trackId) this.pastedElements.push({ trackId, elementId: element.id });
		}

		const copiedScenes = collectCompoundScenes({
			scenes: deepCopy.scenes,
			elements: placed,
		});
		return { tracks: updatedTracks, scenes: copiedScenes };
	}

	undo(): void {
		if (this.savedState) {
			removeCopiedScenes({
				tracks: this.savedState,
				scenes: this.result?.scenes ?? [],
			});
		}
	}

	getPastedElements(): { trackId: string; elementId: string }[] {
		return this.pastedElements;
	}
}

/**
 * Place for a pasted layer: its own track if free, then the lowest free track that is not below its
 * own one or `maxTrackIndex`, then a new one on top. No track may move the clips in time, and no
 * other track may hide or mute them, or put them through other sound effects (Main may: clips belong there).
 */
function resolveLayerPlacement({
	tracks,
	trackType,
	timeSpans,
	layer,
	trackFx,
	sourceTrackIndex,
	maxTrackIndex,
}: {
	tracks: SceneTracks;
	trackType: TrackType;
	timeSpans: PlacementTimeSpan[];
	layer: number;
	trackFx: ParamValues | undefined;
	sourceTrackIndex: number;
	maxTrackIndex: number;
}): PlacementResult | null {
	const { overlay, main, audio } = tracks;
	const ordered = [...overlay, main, ...audio];
	const source = ordered[sourceTrackIndex];
	const lowest = trackType === "audio" || !source
		? maxTrackIndex
		: Math.min(maxTrackIndex, sourceTrackIndex);
	const overlayFromBottom = [...overlay].reverse();
	const candidates = [
		source,
		ordered[sourceTrackIndex - 1],
		...(layer < 0
			? [...audio].reverse()
			: layer === 0
				? [main, ...overlayFromBottom]
				: [...overlayFromBottom, main]),
	];
	const start = timeSpans.reduce(
		(earliest, span) => (span.startTime < earliest ? span.startTime : earliest),
		timeSpans[0].startTime,
	);
	for (const track of candidates) {
		if (track?.type !== trackType || (track !== source && (isHiddenOrMuted(track) || (track !== main && !sameEffects(trackAudioFx(track), trackFx ?? {}))))) continue;
		const trackIndex = ordered.indexOf(track);
		if (
			trackIndex <= lowest &&
			canPlaceTimeSpansOnTrack({ track, timeSpans }) &&
			enforceMainTrackStart({
				tracks,
				targetTrackId: track.id,
				requestedStartTime: start,
			}) === start
		) {
			return { kind: "existingTrack", trackId: track.id, trackIndex, trackType };
		}
	}
	return resolveTrackPlacement({
		tracks,
		trackType,
		timeSpans,
		strategy: { type: "alwaysNew", position: "highest" },
	});
}

function isHiddenOrMuted(track: TimelineTrack) {
	return ("hidden" in track && track.hidden) || ("muted" in track && track.muted);
}

function groupClipboardItemsByTrackId({
	clipboardItems,
}: {
	clipboardItems: ElementClipboardItem[];
}): Map<string, ElementClipboardItem[]> {
	const groupedItems = new Map<string, ElementClipboardItem[]>();

	for (const item of clipboardItems) {
		const existingItems = groupedItems.get(item.trackId) ?? [];
		groupedItems.set(item.trackId, [...existingItems, item]);
	}

	return groupedItems;
}

function buildPastedElements({
	items,
	minStart,
	time,
}: {
	items: ElementClipboardItem[];
	minStart: MediaTime;
	time: MediaTime;
}): TimelineElement[] {
	const elementsToAdd: TimelineElement[] = [];

	for (const item of items) {
		const relativeOffset = subMediaTime({
			a: item.element.startTime,
			b: minStart,
		});
		const startTime = maxMediaTime({
			a: ZERO_MEDIA_TIME,
			b: addMediaTime({ a: time, b: relativeOffset }),
		});
		const newElementId = generateUUID();

		elementsToAdd.push({
			...item.element,
			id: newElementId,
			startTime,
			animations: cloneAnimations({
				animations: item.element.animations,
				shouldRegenerateKeyframeIds: true,
			}),
		} as TimelineElement);
	}

	return elementsToAdd;
}

/** Whether the item is a transition part whose clip was copied with it. */
function leadsIntoCopiedClip(item: ElementClipboardItem, items: ElementClipboardItem[]): boolean {
	const into = item.element.transitionOf;
	return into !== undefined && items.some(({ copiedId }) => copiedId === into);
}

/**
 * A transition part or caption copied with its clip belongs to the clip's pasted copy (`pasted` are
 * the copies of `items`, in order), and a crossfade or slide copied with the clip before it too goes
 * on showing that clip's copy. A copy never keeps the link to the original clip, so a part or
 * caption copied without its clip pastes as a plain element. An attached clip copied without the clip it
 * follows goes on following that one where it is (`there`: the clips it is pasted among), and elsewhere is
 * where it was seen.
 */
function linkPastedTransitions<T extends TimelineElement>({ items, pasted, there }: {
	items: ElementClipboardItem[];
	pasted: T[];
	there: ReadonlyMap<string, TimelineElement>;
}): T[] {
	const copyOf = new Map(items.flatMap((item, index) => (item.copiedId !== undefined ? [[item.copiedId, pasted[index]?.id] as const] : [])));
	const copied = (id: string | undefined) => (id !== undefined ? copyOf.get(id) : undefined);
	return pasted.map((copy, index) => {
		// A property that follows one of another clip follows that one's copy.
		const animations = animationsOfCopy(copy.animations, copied);
		const element = animations === copy.animations ? copy : { ...copy, animations };
		const { transitionOf, transitionFrom, captionOf } = items[index].element;
		const links = {
			...(copied(transitionOf) && { transitionOf: copied(transitionOf) }),
			// The clip before the cut counts only with the clip the part leads into.
			...(copied(transitionOf) && copied(transitionFrom) && { transitionFrom: copied(transitionFrom) }),
			...(copied(captionOf) && { captionOf: copied(captionOf) }),
		};
		const { attachedTo } = attachmentOfCopy(items[index].element, copied);
		if (attachedTo) {
			const followed = attachedTo.to.filter((id) => there.has(id) || pasted.some((other) => other.id === id));
			const { free } = items[index];
			if (followed.length > 0) return { ...element, ...links, attachedTo: { ...attachedTo, to: followed } };
			return free ? { ...element, ...links, params: free.params, animations: animationsOfCopy(cloneAnimations({ animations: free.animations, shouldRegenerateKeyframeIds: true }), copied) } : { ...element, ...links };
		}
		return Object.keys(links).length > 0 ? { ...element, ...links } : element;
	});
}
