import {
	Command,
	createElementSelectionResult,
	type CommandResult,
} from "@/commands/base-command";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { EditorCore } from "@/core";
import { applyPlacement, resolveTrackPlacement } from "@/timeline/placement";
import { cloneAnimations } from "@/animation";
import { trackAudioFx, withTrackEffects } from "@/media/track-sound";
import type { MediaTime } from "@/wasm";
import { applyCopiedScenes, removeCopiedScenes } from "./copied-scenes";
import {
	collectCompoundScenes,
	deepCopyCompoundElements,
} from "@/timeline/compound";
import { animationsOfCopy } from "@/timeline/property-follow";
import { linksBetweenCopies, partsCarriedWith } from "@/timeline/transition-link";

interface DuplicateElementsParams {
	elements: { trackId: string; elementId: string }[];
}

export class DuplicateElementsCommand extends Command {
	override readonly label = "history.duplicate" as const;
	private duplicatedElements: { trackId: string; elementId: string }[] = [];
	private savedState: SceneTracks | null = null;
	/** First result, replayed on redo so element, track, and nested scene ids stay the same. */
	private result: { tracks: SceneTracks; scenes: TScene[] } | null = null;
	private elements: DuplicateElementsParams["elements"];

	constructor({ elements }: DuplicateElementsParams) {
		super();
		this.elements = elements;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;
		if (this.result) {
			applyCopiedScenes({ ...this.result });
			return createElementSelectionResult(this.duplicatedElements);
		}
		this.duplicatedElements = [];

		const tracks = [
			...this.savedState.overlay,
			this.savedState.main,
			...this.savedState.audio,
		];
		// The transitions of the duplicated clips go with them (a crossfade only with the clip before it too).
		const carried = partsCarriedWith({ tracks: this.savedState, selected: this.elements });
		const selected = new Set(
			[...this.elements, ...carried].map(({ trackId, elementId }) => `${trackId}\u0000${elementId}`),
		);
		const sources = tracks.flatMap((track) =>
			track.elements.filter((element) => selected.has(`${track.id}\u0000${element.id}`)),
		);
		// Duplicated compound clips get their own copy of their nested scenes (one copy pass, so
		// clips that shared a scene still share its copy).
		const deepCopy = deepCopyCompoundElements({
			elements: sources.map((element) =>
				buildDuplicateElement({
					element,
					id: generateUUID(),
					startTime: element.startTime,
				}),
			),
			sourceScenes: editor.scenes.getScenes(),
			into: { tracks: this.savedState, scenes: editor.scenes.getScenes() },
		});
		// A transition part or caption duplicated with its clip belongs to the clip's copy, as with
		// Paste; one duplicated without its clip is a plain element.
		const copyId = new Map(
			sources.map((element, index) => [element.id, deepCopy.elements[index].id]),
		);
		const linksOf = linksBetweenCopies(this.savedState);
		const duplicateOf = new Map(
			sources.map((element, index) => [
				element,
				{
					...deepCopy.elements[index],
					// Another piece of the same multicam clip has the clip's name.
					...(isSamePiece(element, deepCopy.elements[index]) && { name: element.name }),
					...linksOf({ element, copyOf: (id) => copyId.get(id) }),
					...(element.animations && { animations: animationsOfCopy(deepCopy.elements[index].animations, (id) => copyId.get(id)) }),
				},
			]),
		);
		const placed: TimelineElement[] = [];

		let updatedTracks = this.savedState;

		// Each new track goes on top, so the lowest source comes first and the copies cover each
		// other as their sources do.
		for (const track of tracks.reverse()) {
			const newTrackElements = track.elements.flatMap((element) => {
				const duplicate = duplicateOf.get(element);
				return duplicate ? [duplicate] : [];
			});

			if (newTrackElements.length === 0) {
				continue;
			}

			const placementResult = resolveTrackPlacement({
				tracks: updatedTracks,
				trackType: track.type,
				timeSpans: [],
				strategy: { type: "alwaysNew", position: "highest" },
			});
			if (!placementResult || placementResult.kind !== "newTrack") {
				continue;
			}

			const applied = applyPlacement({
				tracks: updatedTracks,
				placementResult,
				elements: newTrackElements,
			});
			if (!applied) {
				continue;
			}

			updatedTracks = withTrackEffects(applied.updatedTracks, applied.targetTrackId, trackAudioFx(track));
			placed.push(...newTrackElements);

			this.duplicatedElements.unshift(
				...newTrackElements.map((element) => ({
					trackId: applied.targetTrackId,
					elementId: element.id,
				})),
			);
		}
		if (placed.length === 0) return { changed: false };

		const copiedScenes = collectCompoundScenes({
			scenes: deepCopy.scenes,
			elements: placed,
		});
		this.result = { tracks: updatedTracks, scenes: copiedScenes };
		applyCopiedScenes({ ...this.result });

		return createElementSelectionResult(this.duplicatedElements);
	}

	undo(): void {
		if (this.savedState) {
			removeCopiedScenes({
				tracks: this.savedState,
				scenes: this.result?.scenes ?? [],
			});
		}
	}

	getDuplicatedElements(): { trackId: string; elementId: string }[] {
		return this.duplicatedElements;
	}
}

const isSamePiece = (element: TimelineElement, copy: TimelineElement) =>
	element.type === "compound" && copy.type === "compound" && copy.sceneId === element.sceneId;

function buildDuplicateElement({
	element,
	id,
	startTime,
}: {
	element: TimelineElement;
	id: string;
	startTime: MediaTime;
}): TimelineElement {
	return {
		...element,
		id,
		name: `${element.name} (copy)`,
		startTime,
		animations: cloneAnimations({
			animations: element.animations,
			shouldRegenerateKeyframeIds: true,
		}),
	};
}
