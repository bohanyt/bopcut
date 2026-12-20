import type { SourceWord } from "@/media/words";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { audio, scene, t } from "@/timeline/__tests__/compound-fixtures";

export const LINE = "every morning the baker opens his little shop before anyone wakes up";
/** Words of `step` seconds each, said for 0.4 of them or less; `pauses`: more silence before a word, by its index. */
export function say(line: string, { start = 0, step = 0.5, pauses = {} }: { start?: number; step?: number; pauses?: Record<number, number> } = {}): SourceWord[] {
	let at = start;
	return line.split(" ").map((word, i) => {
		at += pauses[i] ?? 0;
		const spoken = { text: word, start: at, end: at + step * 0.8 };
		at += step;
		return spoken;
	});
}

export const voiceClip = (id: string, start: number, duration: number, mediaId = "old") => ({ ...audio(id, start, duration), mediaId, agentId: id, trimEnd: t(0), sourceDuration: t(duration) }) as TimelineElement;

export function project({ main = [], texts = [], shapes = [], sounds = [], music = [], voice = [voiceClip("voice", 0, 6)] }: { main?: TimelineElement[]; texts?: TimelineElement[]; shapes?: TimelineElement[]; sounds?: TimelineElement[]; music?: TimelineElement[]; voice?: TimelineElement[] }, more: Partial<TScene> = {}): TScene {
	return scene("main", {
		overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: texts }, { id: "t-gfx", name: "Graphic", type: "graphic", hidden: false, elements: shapes }],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
		audio: [{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: voice }, { id: "t-sound", name: "Sound", type: "audio", muted: false, elements: sounds }, { id: "t-music", name: "Music", type: "audio", muted: false, elements: music }],
	} as SceneTracks, more);
}
