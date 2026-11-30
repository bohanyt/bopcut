import { expect, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { ImageElement, VideoElement } from "@/timeline";
import { showsVideoWaveform } from "./video-waveform";
import { TIMELINE_TRACK_HEIGHTS_PX, VIDEO_WAVEFORM_STRIP_PX } from "./layout";

const video = (patch: Partial<VideoElement> = {}) => ({ type: "video", id: "v", mediaId: "m", params: {}, ...patch }) as unknown as VideoElement;
const media = (patch: Partial<MediaAsset> = {}) => ({ id: "m", type: "video", name: "rec.mp4", ...patch }) as unknown as MediaAsset;

test("a video clip with sound draws its waveform; silent footage, extracted sound and stills do not", () => {
	expect(showsVideoWaveform({ element: video(), media: media({ hasAudio: true }) })).toBe(true);
	// Imported before sound was probed: shown, the waveform itself is flat when there is none.
	expect(showsVideoWaveform({ element: video(), media: media() })).toBe(true);
	expect(showsVideoWaveform({ element: video(), media: media({ hasAudio: false }) })).toBe(false);
	expect(showsVideoWaveform({ element: video({ isSourceAudioEnabled: false } as Partial<VideoElement>), media: media({ hasAudio: true }) })).toBe(false);
	expect(showsVideoWaveform({ element: video(), media: undefined })).toBe(false);
	expect(showsVideoWaveform({ element: { type: "image", id: "i", mediaId: "m" } as unknown as ImageElement, media: media({ type: "image" }) })).toBe(false);
});

test("video rows are thin, audio rows keep room for the waveform", () => {
	expect(TIMELINE_TRACK_HEIGHTS_PX.video).toBeLessThan(50);
	expect(TIMELINE_TRACK_HEIGHTS_PX.audio).toBe(50);
	// Thumbnails keep most of a video row when the strip is drawn.
	expect(TIMELINE_TRACK_HEIGHTS_PX.video - VIDEO_WAVEFORM_STRIP_PX).toBeGreaterThanOrEqual(28);
});
