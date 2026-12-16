import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { isVisualElement, updateElementInSceneTracks } from "@/timeline";
import type { SceneTracks } from "@/timeline";
import { buildDefaultEffectInstance, inRunOrder } from "@/effects";
import type { ParamValues } from "@/params";

export class AddClipEffectCommand extends Command {
	override readonly label = "history.addEffect" as const;
	private savedState: SceneTracks | null = null;
	private effectId: string | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly effectType: string;
	private readonly params: ParamValues | undefined;

	constructor({
		trackId,
		elementId,
		effectType,
		params,
	}: {
		trackId: string;
		elementId: string;
		effectType: string;
		/** Settings other than the defaults. */
		params?: ParamValues;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.effectType = effectType;
		this.params = params;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			update: (element) => {
				if (!isVisualElement(element)) return element;
				const effect = buildDefaultEffectInstance({
					effectType: this.effectType,
					id: this.effectId ?? undefined,
					params: this.params,
				});
				this.effectId = effect.id;
				return { ...element, effects: [...inRunOrder([...(element.effects ?? []), effect])] };
			},
		});

		editor.timeline.updateTracks(updatedTracks);
		return undefined;
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}

	getEffectId(): string | null {
		return this.effectId;
	}
}
