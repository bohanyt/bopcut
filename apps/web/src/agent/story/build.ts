// A story as clips: when each line and each real clip plays, what is seen on which word, where the music runs. Pure.
import type { Heard } from "../acting/said";
import type { AgentAsset, AgentElement } from "../elements";
import { outlineOf, spokenCaptions } from "../spoken-captions";

export type Ref = { asset: AgentAsset } | { mediaId: string };
/** `at`: seconds after the first one that is seen; `trim`: where it begins in its file; none of `ref`: still to be found. */
export type StoryShot = { name: string; ref?: Ref; need?: string; trim: number; /** Less than 1: its file is too short for its place, and plays slower. */ speed?: number; at: number; params: Record<string, number> };
/** `words`: seconds from the start of its sound. */
export type StoryPart =
	| { kind: "say"; words: Heard[]; length: number; voice?: { ref: Ref; name: string; from: number; volume: number }; shots: StoryShot[]; pause: number; music?: number | false }
	| { kind: "clip"; name: string; ref: Ref; from: number; to: number; volume: number; said: { who: string; words: Heard[] }[]; params: Record<string, number> };
export type StoryMusic = { ref: Ref; name: string; length: number; from: number; volume: number };

/** The voice starts a little after its picture, and a picture comes a moment before its word. */
export const LEAD = 0.1;
const EARLY = 0.06;
/** The shortest a shot is seen. */
export const SHORTEST = 0.5;
/** Seconds the music starts before a line and goes on after it, and how long it fades there and at the end. */
const BEFORE = 0.1, AFTER = 0.35, FADE = [0.25, 0.45, 1.2] as const;

const slug = (name: string) => name.toLowerCase().normalize("NFKD").replace(/\.[a-z0-9]{1,5}$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "clip";

export type Story = { main: AgentElement[]; voice: AgentElement[]; captions: AgentElement[]; music: AgentElement[]; /** When each part starts, and its pictures, from second 0 of the story. */ times: { from: number; to: number; shots: { at: number; to: number }[] }[]; length: number };

/** How long each part is seen, in whole frames. */
const lengthOf = (part: StoryPart, onFrame: (time: number) => number) => onFrame(part.kind === "clip" ? part.to - part.from : LEAD + part.length + part.pause);
/** When the pictures of a line change, from its start. */
const cutsOf = (part: Extract<StoryPart, { kind: "say" }>, onFrame: (time: number) => number) => part.shots.map(({ at }, i) => (i ? onFrame(Math.max(0, LEAD + at - EARLY)) : 0));

/** How long each picture of a line is seen, to tell whether its file is long enough. */
export function shotLengths(part: Extract<StoryPart, { kind: "say" }>, fps: number): number[] {
	const onFrame = (time: number) => Math.round(time * fps) / fps, cuts = [...cutsOf(part, onFrame), lengthOf(part, onFrame)];
	return part.shots.map((_, i) => cuts[i + 1] - cuts[i]);
}

export function buildStory(parts: readonly StoryPart[], { id, canvas, fps, start, speakers, captions, music }: {
	id: string; canvas: { width: number; height: number }; fps: number; /** Where on the timeline. */ start: number; speakers: readonly string[]; captions: boolean; music?: StoryMusic;
}): Story {
	const onFrame = (time: number) => Math.round(time * fps) / fps, main: AgentElement[] = [], voice: AgentElement[] = [], beds: AgentElement[] = [], spoken: { outline: string; words: Heard[] }[] = [], times: Story["times"] = [];
	// Named by what they show, so that a change by hand stays with its picture when others come in before it.
	const uses = new Map<string, number>(), named = (kind: string, name: string) => { const key = `${id}-${kind}-${slug(name)}`, nth = (uses.get(key) ?? 0) + 1; uses.set(key, nth); return nth === 1 ? key : `${key}-${nth}`; };
	const moved = (words: readonly Heard[], by: number) => words.map((word) => ({ ...word, start: word.start + by, end: word.end + by }));
	let time = 0;
	for (const [i, part] of parts.entries()) {
		const length = lengthOf(part, onFrame), from = time;
		time = onFrame(time + length);
		if (part.kind === "clip") {
			// Pieces that go on from one another play through.
			const goesOn = (other: StoryPart | undefined, gap: (clip: Extract<StoryPart, { kind: "clip" }>) => number) => other?.kind === "clip" && other.name === part.name && Math.abs(gap(other)) < 0.05;
			main.push({
				agent_id: named("clip", part.name), name: part.name, ...part.ref, start: start + from, duration: time - from, trimStart: part.from, sourceAudio: true,
				params: { ...part.params, volume: part.volume, ...(!goesOn(parts[i - 1], (other) => other.to - part.from) && { fadeIn: 0.04 }), ...(!goesOn(parts[i + 1], (other) => other.from - part.to) && { fadeOut: 0.06 }) },
			});
			spoken.push(...part.said.map(({ who, words }) => ({ outline: outlineOf(speakers, who), words: moved(words, from) })));
			times.push({ from, to: time, shots: [] });
			continue;
		}
		const cuts = [...cutsOf(part, onFrame), length];
		for (const [j, { name, ref, need, trim, speed, params }] of part.shots.entries()) {
			const placed = { start: start + from + cuts[j], duration: cuts[j + 1] - cuts[j] };
			main.push(ref
				? { agent_id: named("shot", name), name, ...ref, ...placed, ...(trim > 0 && { trimStart: trim }), ...(speed && { speed }), params }
				: { agent_id: named("need", name), name: `To find: ${name}`, ...placed, compound: { elements: [{ agent_id: "what", name: "What", track: { name: "What", type: "text" }, text: need ?? name, start: 0, duration: placed.duration, params: { fontSize: 5, color: "#ffffff" } }] } });
		}
		if (part.voice) voice.push({ agent_id: named("voice", part.voice.name), name: part.voice.name, ...part.voice.ref, start: start + from + LEAD, duration: Math.min(part.length, time - from - LEAD), trimStart: part.voice.from, params: { volume: part.voice.volume } });
		spoken.push({ outline: outlineOf(speakers, ""), words: moved(part.words, from + LEAD) });
		times.push({ from, to: time, shots: part.shots.map((_, j) => ({ at: from + cuts[j], to: from + cuts[j + 1] })) });
	}
	if (music) {
		// It plays under the narrator, is silent while a clip has its own sound, and then goes on where it was.
		let heard = music.from, last = 0;
		const under = (i: number) => { const part = parts[i]; return part?.kind === "say" && part.music !== false; };
		for (let i = 0; i < parts.length; i++) {
			if (!under(i)) continue;
			const first = i, jump = (parts[i] as { music?: number | false }).music;
			while (under(i + 1) && typeof (parts[i + 1] as { music?: number | false }).music !== "number") i++;
			if (typeof jump === "number") heard = jump;
			const ends = i === parts.length - 1;
			let at = onFrame(Math.max(last, times[first].from - (first ? BEFORE : 0)));
			const until = onFrame(Math.min(time, times[i].to + (ends ? 0 : AFTER))), begins = at;
			while (until - at > 1 / fps / 2) {
				// Where the song is over, it starts again.
				if (heard > music.length - 1) heard = Math.min(music.from, Math.max(0, music.length - 1));
				const length = Math.min(until - at, music.length - heard);
				beds.push({ agent_id: named("music", music.name), name: music.name, ...music.ref, start: start + at, duration: length, trimStart: heard, params: { volume: music.volume, ...(at === begins && { fadeIn: FADE[0] }), ...(until - at - length < 0.01 && { fadeOut: Math.min(FADE[ends ? 2 : 1], length / 2) }) } });
				at += length;
				heard += length;
			}
			last = until;
		}
	}
	return { main, voice, music: beds, captions: captions ? spokenCaptions(spoken.filter(({ words }) => words.length), { canvas, id, start, length: time, fps }) : [], times, length: time };
}
