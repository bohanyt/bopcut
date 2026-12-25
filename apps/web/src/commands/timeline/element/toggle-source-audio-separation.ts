import { EditorCore } from "@/core";
import { Command, type CommandResult } from "@/commands/base-command";
import {
	buildSeparatedAudioElement,
	canExtractSourceAudio,
	isSeparatedAudioOf,
	isSourceAudioSeparated,
} from "@/timeline/audio-separation";
import {
	applyPlacement,
	type PlacementResult,
	type PlacementStrategy,
	resolveTrackPlacement,
} from "@/timeline/placement";
import { sameEffects, trackAudioFx, withTrackEffects } from "@/media/track-sound";
import { updateElementInSceneTracks } from "@/timeline/track-element-update";
import type {
	SceneTracks,
	TimelineElement,
	VideoElement,
} from "@/timeline/types";
import { generateUUID } from "@/utils/id";

export class ToggleSourceAudioSeparationCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly audioId = generateUUID();
	private readonly audioTrackId = generateUUID();

	constructor(
		private readonly params: {
			trackId: string;
			elementId: string;
		},
	) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		const sourceTrack = [
			...this.savedState.overlay,
			this.savedState.main,
			...this.savedState.audio,
		].find((track) => track.id === this.params.trackId);
		if (!sourceTrack) {
			return;
		}
		const sourceElement = sourceTrack.elements.find(
			(element) => element.id === this.params.elementId,
		) as TimelineElement | undefined;
		if (!sourceElement || sourceElement.type !== "video") {
			return;
		}
		const videoElement: VideoElement = sourceElement;

		if (isSourceAudioSeparated({ element: videoElement })) {
			// The video plays its own sound again, so the separated clip goes: both would play.
			const audio = this.savedState.audio.map((track) => {
				const elements = track.elements.filter((element) => !isSeparatedAudioOf({ audio: element, video: videoElement }));
				return elements.length === track.elements.length ? track : { ...track, elements };
			});
			editor.timeline.updateTracks(
				updateSourceAudioEnabled({
					tracks: { ...this.savedState, audio },
					trackId: this.params.trackId,
					elementId: this.params.elementId,
					isSourceAudioEnabled: true,
				}),
			);
			return;
		}

		const mediaAsset = editor.media
			.getAssets()
			.find((asset) => asset.id === videoElement.mediaId);
		if (!canExtractSourceAudio(videoElement, mediaAsset)) {
			return;
		}
		if (videoElement.duration <= 0) {
			return;
		}

		const separatedAudioElement = {
			...buildSeparatedAudioElement({
				sourceElement: videoElement,
				keyframeIdPrefix: this.audioId,
			}),
			id: this.audioId,
		};
		// It goes on through the sound effects of the video's track, and through no others.
		const { savedState } = this;
		const source = [...savedState.overlay, savedState.main].find(({ id }) => id === this.params.trackId);
		const audioFx = source ? trackAudioFx(source) : {};
		const place = (strategy: PlacementStrategy) => resolveTrackPlacement({
			tracks: savedState,
			trackType: "audio",
			timeSpans: [
				{
					startTime: separatedAudioElement.startTime,
					duration: separatedAudioElement.duration,
				},
			],
			strategy,
		});
		const placementResult = savedState.audio.filter((track) => sameEffects(trackAudioFx(track), audioFx))
			.reduce<PlacementResult | null>((found, { id }) => found ?? place({ type: "explicit", trackId: id }), null) ?? place({ type: "alwaysNew", position: "highest" });
		if (!placementResult) {
			return;
		}
		const appliedPlacement = applyPlacement({
			tracks: this.savedState,
			placementResult,
			elements: [separatedAudioElement],
			newTrackId: this.audioTrackId,
		});
		if (!appliedPlacement) {
			return;
		}

		editor.timeline.updateTracks(
			updateSourceAudioEnabled({
				tracks: placementResult.kind === "newTrack" ? withTrackEffects(appliedPlacement.updatedTracks, appliedPlacement.targetTrackId, audioFx) : appliedPlacement.updatedTracks,
				trackId: this.params.trackId,
				elementId: this.params.elementId,
				isSourceAudioEnabled: false,
			}),
		);
	}

	undo(): void {
		if (!this.savedState) {
			return;
		}

		const editor = EditorCore.getInstance();
		editor.timeline.updateTracks(this.savedState);
	}
}

function updateSourceAudioEnabled({
	tracks,
	trackId,
	elementId,
	isSourceAudioEnabled,
}: {
	tracks: SceneTracks;
	trackId: string;
	elementId: string;
	isSourceAudioEnabled: boolean;
}): SceneTracks {
	return updateElementInSceneTracks({
		tracks,
		trackId,
		elementId,
		elementPredicate: (element): element is VideoElement =>
			element.type === "video",
		update: (element) => ({
			...element,
			isSourceAudioEnabled,
		}),
	});
}
