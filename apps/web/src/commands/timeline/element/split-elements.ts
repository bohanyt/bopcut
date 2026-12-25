import { changedHumanFields, withHumanFields } from "@/timeline/human-fields";
import {
	Command,
	createElementSelectionResult,
	type CommandResult,
} from "@/commands/base-command";
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { EditorCore } from "@/core";
import { shareOutCutCaptions } from "@/timeline/caption-link";
import { splitElementAt } from "@/timeline/split";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { DEFAULT_FPS } from "@/fps/defaults";
import type { StaticMessageKey } from "@/i18n/translate";

export class SplitElementsCommand extends Command {
	/** Keeping one side is a trim (Delete left, Premiere's Trim Previous Edit), not a split. */
	override readonly label: StaticMessageKey;
	private savedState: SceneTracks | null = null;
	private rightSideElements: ElementRef[] = [];
	private readonly splitIds = new Map<ElementRef, string>();
	private readonly elements: ElementRef[];
	private readonly splitTime: MediaTime;
	private readonly retainSide: "both" | "left" | "right";
	private readonly closeGap: boolean;
	private readonly selected?: ElementRef[];

	constructor({
		elements,
		splitTime,
		retainSide = "both",
		closeGap = false,
		selected,
	}: {
		elements: ElementRef[];
		splitTime: MediaTime;
		retainSide?: "both" | "left" | "right";
		/**
		 * With `retainSide: "right"`: the rest moves back to where the clip started, so the removed part
		 * leaves no hole. Nothing else moves (with ripple editing on, the ripple moves what follows).
		 */
		closeGap?: boolean;
		/** Stays selected, as the right part where it was split. By default all right parts are selected. */
		selected?: ElementRef[];
	}) {
		super();
		this.label = retainSide === "both" ? "history.split" : "history.trim";
		this.elements = elements;
		this.splitTime = splitTime;
		this.retainSide = retainSide;
		this.closeGap = closeGap && retainSide === "right";
		this.selected = selected;
	}

	getRightSideElements(): ElementRef[] {
		return this.rightSideElements;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const before = editor.scenes.getActiveScene().tracks;
		const fps = editor.project.getActiveOrNull()?.settings.fps ?? DEFAULT_FPS;
		const minDuration = Math.round((TICKS_PER_SECOND * fps.denominator) / fps.numerator);
		this.savedState = null;
		this.rightSideElements = [];
		let didSplit = false;
		// The part after the split of each clip, by its id.
		const after = new Map<string, string>();
		const cutIds = new Set<string>();

		const splitTrack = <
			TTrack extends { id: string; elements: TimelineElement[] },
		>(
			track: TTrack,
		): TTrack => {
			const elementsToSplit = this.elements.filter(
				(target) => target.trackId === track.id,
			);

			if (elementsToSplit.length === 0) {
				return track;
			}

			let changed = false;
			const elements = track.elements.flatMap((element) => {
				const target = elementsToSplit.find(
					(target) => target.elementId === element.id,
				);
				if (
					!target ||
					this.splitTime <= element.startTime ||
					this.splitTime >= element.startTime + element.duration
				) {
					return [element];
				}
				const left = this.splitTime - element.startTime;
				const right = element.duration - left;
				if (
					(this.retainSide !== "right" && left < minDuration) ||
					(this.retainSide !== "left" && right < minDuration)
				) return [element];

				const rightId = this.splitIds.get(target) ?? generateUUID();
				this.splitIds.set(target, rightId);
				const parts = splitElementAt({
					element,
					splitTime: this.splitTime,
					rightId,
					boundaryIdPrefix: rightId,
				});
				if (!parts) return [element];
				if (this.closeGap) parts.right = { ...parts.right, startTime: element.startTime };
				if (!editor.command.isAgent && element.agentId) {
					for (const side of ["left", "right"] as const) {
						const timing = changedHumanFields(element, parts[side]).filter((field) =>
							field === "start" || field === "duration" || field === "trimStart");
						parts[side] = withHumanFields(parts[side], [...(element.humanFields ?? []), ...timing]);
					}
				}
				changed = true;
				didSplit = true;
				cutIds.add(element.id);
				if (this.retainSide !== "left") after.set(element.id, rightId);

				// Single-sided trims keep the original clip's fades and presets.
				if (this.retainSide === "left") {
					return [{ ...parts.left, params: element.params }];
				}
				this.rightSideElements.push({ trackId: track.id, elementId: rightId });
				return this.retainSide === "right"
					? [{ ...parts.right, params: element.params }]
					: [parts.left, element.agentId ? { ...parts.right, agentId: rightId } : parts.right];
			});

			return changed ? { ...track, elements } : track;
		};

		const updatedTracks: SceneTracks = {
			overlay: before.overlay.map(splitTrack),
			main: splitTrack(before.main),
			audio: before.audio.map(splitTrack),
		};
		if (!didSplit) {
			return { changed: false };
		}

		this.savedState = before;
		const right = new Set(after.values());
		// A caption split with its voice is shared out like one whose voice alone is split.
		const shared = shareOutCutCaptions({ tracks: updatedTracks, voices: cutIds, after, cut: new Set([...cutIds, ...right]), later: right });
		editor.timeline.updateTracks(shared);
		const there = new Set([shared.main, ...shared.overlay, ...shared.audio].flatMap(({ elements }) => elements.map(({ id }: TimelineElement) => id)));
		this.rightSideElements = this.rightSideElements.filter(({ elementId }) => there.has(elementId));

		if (this.selected) {
			return createElementSelectionResult(this.selected.map((ref) => {
				const target = this.elements.find(({ trackId, elementId }) => trackId === ref.trackId && elementId === ref.elementId);
				const rightId = target && this.splitIds.get(target);
				return this.rightSideElements.find(({ elementId }) => elementId === rightId) ?? ref;
			}));
		}
		if (this.rightSideElements.length > 0) {
			return createElementSelectionResult(this.rightSideElements);
		}
		return undefined;
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}
}
