import { EditorCore } from "@/core";
import { generateUUID } from "@/utils/id";
import { Command, type CommandResult } from "@/commands/base-command";
import { getElementLocalTime } from "@/animation";
import { maskAt, maskPatch } from "@/masks/at-time";
import { insertPointOnFreeformSegment } from "@/masks/freeform/definition";
import type { ElementBounds } from "@/preview/element-bounds";
import { isMaskableElement, updateElementInSceneTracks } from "@/timeline";
import type { MaskableElement, SceneTracks } from "@/timeline";
import { mediaTime } from "@/wasm";

function insertPointIntoElementMask({
	element,
	maskId,
	segmentIndex,
	canvasPoint,
	bounds,
	pointId,
	time,
}: {
	element: MaskableElement;
	maskId: string;
	segmentIndex: number;
	canvasPoint: { x: number; y: number };
	bounds: ElementBounds;
	pointId: string;
	/** The moment on the timeline the point was placed at: the mask is where its keyframes put it then. */
	time: number;
}): { element: MaskableElement; insertedPointId: string | null } {
	const masks = element.masks ?? [];
	const mask = masks.find((candidate) => candidate.id === maskId);
	if (mask?.type !== "freeform") return { element, insertedPointId: null };
	const localTime = mediaTime({ ticks: getElementLocalTime({ timelineTime: time, elementStartTime: element.startTime, elementDuration: element.duration }) });
	const { params } = maskAt(mask, element.animations, localTime);
	const result = insertPointOnFreeformSegment({ params, segmentIndex, canvasPoint, bounds, pointId });
	if (!result) return { element, insertedPointId: null };
	const patch = maskPatch({ masks, animations: element.animations, maskId, from: params, to: result.params, localTime, bounds });
	return { element: { ...element, ...patch }, insertedPointId: result.pointId };
}

export class InsertFreeformPathMaskPointCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly pointId = generateUUID();
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly maskId: string;
	private readonly segmentIndex: number;
	private readonly canvasPoint: { x: number; y: number };
	private readonly bounds: ElementBounds;
	private readonly time = EditorCore.getInstance().playback.getCurrentTime();

	constructor({
		trackId,
		elementId,
		maskId,
		segmentIndex,
		canvasPoint,
		bounds,
	}: {
		trackId: string;
		elementId: string;
		maskId: string;
		segmentIndex: number;
		canvasPoint: { x: number; y: number };
		bounds: ElementBounds;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.maskId = maskId;
		this.segmentIndex = segmentIndex;
		this.canvasPoint = canvasPoint;
		this.bounds = bounds;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		let insertedPointId: string | null = null;
		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			elementPredicate: isMaskableElement,
			update: (element) => {
				if (!isMaskableElement(element)) return element;
				const result = insertPointIntoElementMask({
					element,
					maskId: this.maskId,
					segmentIndex: this.segmentIndex,
					canvasPoint: this.canvasPoint,
					bounds: this.bounds,
					pointId: this.pointId,
					time: this.time,
				});
				insertedPointId ??= result.insertedPointId;
				return result.element;
			},
		});

		if (!insertedPointId) {
			return undefined;
		}

		editor.timeline.updateTracks(updatedTracks);
		return {
			selection: {
				selectedMaskPoints: {
					trackId: this.trackId,
					elementId: this.elementId,
					maskId: this.maskId,
					pointIds: [insertedPointId],
				},
			},
		};
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}
}
