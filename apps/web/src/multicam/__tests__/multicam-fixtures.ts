// A finished multicam clip for the tests: Host (0-60 s), Guest (4.5-54.5 s) and the microphone (0-68 s, heard).
import type { CompoundElement, SceneTracks, TScene, TimelineElement } from "@/timeline";
import { audio, fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import { buildMulticam } from "../create";

export const FPS = { numerator: 30, denominator: 1 };
const named = <T extends TimelineElement>(element: T, name: string): T => ({ ...element, name, agentId: element.id });

/** Two cameras and a microphone on their own tracks, lined up. `first`: what is before them on Main. */
export function recordings(first: TimelineElement[] = []): TScene[] {
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks = {
		overlay: [{ id: "t-b", name: "B", type: "video", muted: false, hidden: false, elements: [named(video("cam-2", 4.5, 50), "Guest.mp4")] }],
		main: { ...host.tracks.main, elements: [...first, named(video("cam-1", 0, 60), "Host.mp4")] },
		audio: [{ ...host.tracks.audio[0], id: "t-mic", elements: [{ ...named(audio("mic", 0, 68), "Mic.wav"), trimStart: t(2) } as TimelineElement] }],
	} as SceneTracks;
	return scenes;
}
export const CLIPS = [{ trackId: "t-main", elementId: "cam-1" }, { trackId: "t-b", elementId: "cam-2" }, { trackId: "t-mic", elementId: "mic" }];

/** They as one multicam clip: ids are `angle-1`, `angle-2`, `angle-3` (the microphone's track). */
export function multicam(options: Partial<Parameters<typeof buildMulticam>[0]> = {}) {
	let next = 0;
	return buildMulticam({ scenes: recordings(), hostSceneId: "main", refs: CLIPS, fps: FPS, sound: ["media-mic"], name: "Episode", newId: () => `angle-${++next}`, ...options });
}

export const pieceOf = (scenes: TScene[]): CompoundElement => {
	const { overlay, main, audio: sounds } = getHost(scenes).tracks;
	return [main, ...overlay, ...sounds].flatMap((track): TimelineElement[] => track.elements).find((element) => element.type === "compound") as CompoundElement;
};

/** Main of the host with the clip cut into these pieces, `[start, end, angle]` in seconds. */
export function cutInto(scenes: TScene[], pieces: readonly (readonly [number, number, number])[]): TScene[] {
	const piece = pieceOf(scenes);
	const { angles } = scenes.find(({ id }) => id === piece.sceneId)!.multicam!;
	return scenes.map((scene) => (scene.id === "main" ? { ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: pieces.map(([from, to, number], index): CompoundElement => ({
		...piece, id: index ? `piece-${index + 1}` : piece.id, ...(piece.agentId && { agentId: index ? `${piece.agentId}~${index + 1}` : piece.agentId }),
		startTime: t(from), trimStart: t(from), duration: t(to - from), trimEnd: t(0), angle: angles[number - 1],
	})) } } } : scene));
}
