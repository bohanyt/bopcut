import { describe, expect, test } from "bun:test";
import { DiagnosticsManager } from "@/core/managers/diagnostics-manager";
import type { CompoundElement, SceneTracks, TScene } from "@/timeline";
import { audio, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import { registerTranscriptionDiagnostics, TRANSCRIPTION_DIAGNOSTICS_SCOPE, TRANSCRIPTION_NO_AUDIO, TRANSCRIPTION_SOUND_OFF } from "./diagnostics";

const media = [
	{ id: "media-clip", type: "video" as const, hasAudio: true },
	{ id: "media-silent", type: "video" as const, hasAudio: false },
	{ id: "media-music", type: "audio" as const },
];

/** The transcription notes the Captions panel shows for a timeline. */
function notes(tracks: Partial<SceneTracks>, nested: TScene[] = []): string[] {
	const open: TScene = scene("main", {
		overlay: [],
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		audio: [],
		...tracks,
	});
	const editor = {
		scenes: { getActiveSceneOrNull: () => open, getScenes: () => [open, ...nested] },
		media: { getAssets: () => media },
	};
	const diagnostics = new DiagnosticsManager(editor as never);
	registerTranscriptionDiagnostics({ diagnostics });
	return diagnostics.getActive({ scope: TRANSCRIPTION_DIAGNOSTICS_SCOPE }).map(({ id }) => id);
}

const main = (elements: SceneTracks["main"]["elements"], extra: { muted?: boolean; hidden?: boolean } = {}): Partial<SceneTracks> => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, ...extra, elements },
});
const soundOff = (id: string) => ({ ...video(id, 0, 4), isSourceAudioEnabled: false });

describe("what the Captions panel says when there is nothing to transcribe", () => {
	test("a clip with sound playing: nothing to say", () => {
		expect(notes(main([video("clip", 0, 4)]))).toEqual([]);
		expect(notes({ audio: [{ id: "a", name: "Music", type: "audio", muted: false, elements: [audio("music", 0, 4)] }] })).toEqual([]);
	});

	test("no clip with sound: add one", () => {
		expect(notes({})).toEqual([TRANSCRIPTION_NO_AUDIO]);
		expect(notes(main([video("silent", 0, 4)]))).toEqual([TRANSCRIPTION_NO_AUDIO]);
	});

	test("a clip with sound that does not play says the sound is switched off, not that there is none", () => {
		// A video an agent draft added without its own sound, or whose separated audio clip was removed.
		expect(notes(main([soundOff("clip")]))).toEqual([TRANSCRIPTION_SOUND_OFF]);
		expect(notes(main([{ ...video("clip", 0, 4), params: { muted: true } }]))).toEqual([TRANSCRIPTION_SOUND_OFF]);
		expect(notes(main([video("clip", 0, 4)], { muted: true }))).toEqual([TRANSCRIPTION_SOUND_OFF]);
		expect(notes(main([video("clip", 0, 4)], { hidden: true }))).toEqual([TRANSCRIPTION_SOUND_OFF]);
		// A video without sound beside a switched-off one is still switched-off sound.
		expect(notes(main([video("silent", 0, 4), soundOff("clip")]))).toEqual([TRANSCRIPTION_SOUND_OFF]);
	});

	test("the same inside a compound clip: muted, on a hidden track, or with a hidden track inside", () => {
		const inner = (hidden = false) => scene("inner", {
			overlay: [],
			main: { id: "inner-main", name: "Cam", type: "video", muted: false, hidden, elements: [video("clip", 0, 4)] },
			audio: [],
		});
		const compound = (params: Record<string, boolean> = {}) => ({
			id: "comp", type: "compound", name: "comp", sceneId: "inner", startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params,
		}) as unknown as CompoundElement;
		const holding = (element: CompoundElement, hidden = false) => main([element as never], { hidden });
		expect(notes(holding(compound()), [inner()])).toEqual([]);
		expect(notes(holding(compound({ muted: true })), [inner()])).toEqual([TRANSCRIPTION_SOUND_OFF]);
		expect(notes(holding(compound(), true), [inner()])).toEqual([TRANSCRIPTION_SOUND_OFF]);
		expect(notes(holding(compound()), [inner(true)])).toEqual([TRANSCRIPTION_SOUND_OFF]);
		// A compound clip of a video without sound has nothing to switch on.
		const silentInner = scene("inner", { overlay: [], main: { id: "inner-main", name: "Cam", type: "video", muted: false, hidden: false, elements: [video("silent", 0, 4)] }, audio: [] });
		expect(notes(holding(compound({ muted: true })), [silentInner])).toEqual([TRANSCRIPTION_NO_AUDIO]);
	});
});
