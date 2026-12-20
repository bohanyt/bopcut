// A cover as a scene of ordinary clips (pure): the picture on Main and two lines of text over it, and later its
// cut-out subject between them (cover/layout says where everything goes).
import { buildDefaultEffectInstance, registerDefaultEffects } from "@/effects";
import type { TCanvasSize } from "@/project/types";
import { buildTextElement, buildElementFromMedia } from "@/timeline/element-utils";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { buildDefaultScene } from "@/timeline/scenes";
import type { ImageElement, SceneTracks, TextElement, TScene } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { ZERO_MEDIA_TIME } from "@/wasm";
import { BEHIND_BLUR, BEHIND_BRIGHTNESS, coverLineParams, coverPictureParams, type SubjectPlace } from "./layout";

/** A picture in Media, with its size when it is known. */
export type CoverPicture = { mediaId: string; name: string; width?: number; height?: number };

const pictureClip = ({ mediaId, name }: CoverPicture, params: ImageElement["params"]): ImageElement => {
	const clip = buildElementFromMedia({ mediaId, mediaType: "image", name, duration: DEFAULT_NEW_ELEMENT_DURATION, startTime: ZERO_MEDIA_TIME }) as ImageElement;
	return { ...clip, id: generateUUID(), params: { ...clip.params, ...params } };
};

/** The scene of a new cover: the whole picture and up to two lines of text, complete without a cut-out subject. */
export function coverScene({ name, canvas, picture, lines }: { name: string; canvas: TCanvasSize; picture: CoverPicture; lines: readonly string[] }): TScene {
	const base = buildDefaultScene({ name, isMain: false });
	const params = coverLineParams(canvas);
	// The second line is under the first, as it is read.
	const texts = lines.map((content, index) => {
		const text = buildTextElement({ raw: { name: content, params: { ...params[index], content } }, startTime: ZERO_MEDIA_TIME });
		return { ...buildEmptyTrack({ id: generateUUID(), type: "text" }), elements: [{ ...text, id: generateUUID() } as TextElement] };
	});
	return {
		...base,
		canvasSize: { width: canvas.width, height: canvas.height },
		tracks: { ...base.tracks, overlay: texts, main: { ...base.tracks.main, elements: [pictureClip(picture, coverPictureParams(canvas, picture))] } },
	};
}

/**
 * The cover with its subject: the cutout with an outline on a track between the text and the picture, which gets
 * larger, blurred and darker behind it (one the person moved or resized meanwhile stays where it is). Null
 * when its picture is no longer there.
 */
export function withCoverSubject({ tracks, pictureId, canvas, cutout, place, trackName }: {
	tracks: SceneTracks; pictureId: string; canvas: TCanvasSize; cutout: CoverPicture; place: SubjectPlace; trackName: string;
}): SceneTracks | null {
	const behind = tracks.main.elements.find(({ id }) => id === pictureId);
	if (behind?.type !== "image") return null;
	registerDefaultEffects();
	const subject: ImageElement = {
		...pictureClip(cutout, place.params),
		startTime: behind.startTime,
		duration: behind.duration,
		effects: [buildDefaultEffectInstance({ effectType: "outline", params: { width: place.outline } })],
	};
	const made = { "transform.positionX": 0, "transform.positionY": 0, ...coverPictureParams(canvas, cutout) };
	const untouched = Object.entries(made).every(([key, value]) => Math.abs(Number(behind.params[key] ?? 0) - Number(value)) < 0.01);
	const picture: ImageElement = {
		...behind,
		params: { ...behind.params, ...(untouched && place.behind) },
		effects: [
			...(behind.effects ?? []),
			buildDefaultEffectInstance({ effectType: "blur", params: { intensity: BEHIND_BLUR } }),
			buildDefaultEffectInstance({ effectType: "color-adjust", params: { brightness: BEHIND_BRIGHTNESS } }),
		],
	};
	return {
		...tracks,
		overlay: [...tracks.overlay, { ...buildEmptyTrack({ id: generateUUID(), type: "video", name: trackName }), elements: [subject] }],
		main: { ...tracks.main, elements: tracks.main.elements.map((element) => (element === behind ? picture : element)) },
	};
}
