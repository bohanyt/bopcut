import { toast } from "sonner";
import { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import {
	getKeyframeAtTime,
	updateScalarKeyframeCurve,
	upsertPathKeyframe,
} from "@/animation";
import { Command, type CommandResult } from "@/commands/base-command";
import type { KeyframeClipboardItem } from "@/clipboard";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { updateElementInSceneTracks } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { generateUUID } from "@/utils/id";
import {
	addMediaTime,
	type MediaTime,
	maxMediaTime,
	minMediaTime,
	subMediaTime,
	ZERO_MEDIA_TIME,
} from "@/wasm";

type PasteKeyframeItem = KeyframeClipboardItem & { keyframeId: string };

function pasteKeyframesIntoElement({
	element,
	time,
	clipboardItems,
}: {
	element: TimelineElement;
	time: MediaTime;
	clipboardItems: PasteKeyframeItem[];
}): { element: TimelineElement; dropped: number } {
	let nextElement = element;
	const pasted: { item: PasteKeyframeItem; keyframeId: string }[] = [];
	const { placed, dropped } = placePastedKeyframes({ element, time, clipboardItems });

	for (const { item, time: keyframeTime } of placed) {
		const target = resolveAnimationTarget({
			element: nextElement,
			path: item.propertyPath,
		});
		if (!target) {
			continue;
		}

		const nextAnimations = upsertPathKeyframe({
			animations: nextElement.animations,
			propertyPath: item.propertyPath,
			time: keyframeTime,
			value: item.value,
			interpolation: item.interpolation,
			keyframeId: item.keyframeId,
			channelLayout: target.channelLayout,
			coerceValue: target.coerceValue,
		});
		if (nextAnimations === nextElement.animations) continue;
		const pastedKeyframe = getKeyframeAtTime({
			animations: nextAnimations,
			propertyPath: item.propertyPath,
			time: keyframeTime,
		});
		if (pastedKeyframe) pasted.push({ item, keyframeId: pastedKeyframe.id });

		nextElement = {
			...nextElement,
			animations: nextAnimations,
		};
	}

	// The curves go on once every pasted keyframe is in place: a keyframe's outgoing handle is
	// dropped while the keyframe after it is not there yet.
	let patchedAnimations = nextElement.animations;
	for (const { item, keyframeId } of pasted) {
		for (const curvePatch of item.curvePatches) {
			patchedAnimations = updateScalarKeyframeCurve({
				animations: patchedAnimations,
				propertyPath: item.propertyPath,
				componentKey: curvePatch.componentKey,
				keyframeId,
				patch: curvePatch.patch,
			}) ?? patchedAnimations;
		}
	}

	return {
		element: patchedAnimations === nextElement.animations
			? nextElement
			: { ...nextElement, animations: patchedAnimations },
		dropped,
	};
}

/**
 * The clip time of each pasted key: its place relative to the playhead, counted from the clip's start. A key
 * outside the clip goes onto the clip's nearer end. When several keys of one property land on one time there,
 * only the one nearest to it is pasted, so a pasted key never replaces another; the rest are counted.
 */
function placePastedKeyframes<T extends KeyframeClipboardItem>({
	element,
	time,
	clipboardItems,
}: {
	element: TimelineElement;
	time: MediaTime;
	clipboardItems: T[];
}): { placed: { item: T; time: MediaTime }[]; dropped: number } {
	// Keyframe times count from the start of the clip.
	const localTime = subMediaTime({ a: time, b: element.startTime });
	const best = new Map<string, { item: T; time: MediaTime; distance: number }>();
	// Two copies of one key (same property and time) are one key: neither is counted as left out.
	const seen = new Set<string>();
	let unique = 0;
	for (const item of clipboardItems) {
		const copyKey = `${item.propertyPath}\u0000${item.timeOffset}`;
		if (seen.has(copyKey)) continue;
		seen.add(copyKey);
		unique++;
		const wanted = addMediaTime({ a: localTime, b: item.timeOffset });
		const placedTime = maxMediaTime({
			a: ZERO_MEDIA_TIME,
			b: minMediaTime({ a: wanted, b: element.duration }),
		});
		const distance = Math.abs(wanted - placedTime);
		const key = `${item.propertyPath}\u0000${placedTime}`;
		const current = best.get(key);
		if (!current || distance < current.distance) best.set(key, { item, time: placedTime, distance });
	}
	const timeOf = new Map([...best.values()].map((entry) => [entry.item, entry.time]));
	const placed = clipboardItems.flatMap((item) => {
		const placedTime = timeOf.get(item);
		return placedTime === undefined ? [] : [{ item, time: placedTime }];
	});
	return { placed, dropped: unique - placed.length };
}

export class PasteKeyframesCommand extends Command {
	override readonly recordsHumanFields = true;
	private savedState: SceneTracks | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly time: MediaTime;
	private readonly clipboardItems: PasteKeyframeItem[];
	private told = false;

	constructor({
		trackId,
		elementId,
		time,
		clipboardItems,
	}: {
		trackId: string;
		elementId: string;
		time: MediaTime;
		clipboardItems: KeyframeClipboardItem[];
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.time = time;
		this.clipboardItems = clipboardItems.map((item) => ({ ...item, keyframeId: generateUUID() }));
	}

	execute(): CommandResult | undefined {
		if (this.clipboardItems.length === 0) {
			return { changed: false };
		}

		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;
		let changed = false;
		let dropped = 0;

		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			update: (element) => {
				const result = pasteKeyframesIntoElement({
					element,
					time: this.time,
					clipboardItems: this.clipboardItems,
				});
				dropped = result.dropped;
				changed ||= result.element !== element;
				return result.element;
			},
		});

		// Said once, not again on redo.
		if (dropped > 0 && !this.told) {
			this.told = true;
			toast.warning(getBrowserTranslator()("clipboard.keyframesOutside", { count: dropped }));
		}
		if (!changed) return { changed: false };
		editor.timeline.updateTracks(updatedTracks);
		return undefined;
	}

	undo(): void {
		if (!this.savedState) {
			return;
		}

		const editor = EditorCore.getInstance();
		editor.timeline.updateTracks(this.savedState);
	}
}
