import { expect, test } from "bun:test";
import { asWritten, laidOver, writtenAt } from "../acting/said";
import { barsIn, cropOf } from "./bars";
import { buildStory, type StoryPart } from "./build";
import { framed } from "./framing";
import { readParts } from "./plan";
import { wholeWords } from "./source";

const WIDE = { width: 1920, height: 1080 }, TALL = { width: 1080, height: 1920 };
const said = (text: string, step = 0.5) => text.split(" ").map((word, i) => ({ text: word, start: i * step, end: i * step + step * 0.8 }));
const ref = (path: string) => ({ asset: { path, type: "video" as const, name: path } });
const voice = { ref: ref("vo.wav"), name: "Line 1", from: 0, volume: 2 };

test("a plan is read whole: a file alone is a picture, and everything wrong is told at once", () => {
	const { parts, problems } = readParts([{ say: "One day", show: "a.png" }, { clip: "b.mp4", from: 2, to: 4, said: ["hello", { who: "Ann", says: "hi" }] }, { say: "and then" }]);
	expect(problems).toEqual([]);
	expect(parts).toEqual([
		{ kind: "say", say: "One day", show: [{ file: "a.png" }], pause: 0.2 },
		{ kind: "clip", clip: "b.mp4", from: 2, to: 4, volume: 0, said: [{ says: "hello" }, { says: "hi", who: "Ann" }] },
		{ kind: "say", say: "and then", show: [{ need: 'a picture for "and then"' }], pause: 0.2 },
	]);
	const wrong = readParts([{ say: "x", clip: "y" }, { say: "x", show: [{ file: "a.png" }, { file: "b.png" }] }, { clip: "b.mp4", from: 4, to: 2, crop: { bottom: 95 }, zoom: 2 }]).problems.join("\n");
	for (const part of ["parts[0]: either say", "parts[1].show[1].when", "parts[2]: from and to are seconds", "parts[2].crop", "parts[2] has no zoom: it takes clip, from, to"]) expect(wrong).toContain(part);
});

test("a picture fills the frame with what is left of it, and stays inside it", () => {
	expect(framed(WIDE, WIDE, {})).toEqual({ params: {}, seen: 1 });
	// The bottom fifth is off the frame: a fifth of the width goes too, so nothing is stretched.
	const { params } = framed(WIDE, WIDE, { crop: { bottom: 20 } });
	expect(params["transform.scaleX"]).toBeCloseTo(1.25);
	expect(1080 / 2 + params["transform.positionY"] + (1080 * 1.25) / 2 - 1080).toBeCloseTo(0.2 * 1080 * 1.25, 0);
	const tall = framed(WIDE, TALL, {});
	expect(tall.params["transform.scaleX"]).toBeCloseTo((1920 / 1080) ** 2, 3);
	expect(tall.seen).toBeCloseTo(0.316, 2);
	// Asked for its left edge, it shows that and no black beside it.
	const left = framed(WIDE, TALL, { at: [0, 50] }).params, wide = 1080 * left["transform.scaleX"];
	expect(540 + left["transform.positionX"] - wide / 2).toBeCloseTo(0, 0);
	expect(framed(WIDE, TALL, { whole: true })).toEqual({ params: {}, seen: 1 });
});

test("bars that are in a picture are found when both sides have them, and a dark side of a scene is none", () => {
	const log = (x1: number, x2: number, y1: number, y2: number) => `frame:0\nlavfi.cropdetect.x1=9\nlavfi.cropdetect.y1=400\nframe:1\nlavfi.cropdetect.x1=${x1}\nlavfi.cropdetect.x2=${x2}\nlavfi.cropdetect.y1=${y1}\nlavfi.cropdetect.y2=${y2}\n`;
	expect(barsIn(log(0, 1919, 135, 944), WIDE)).toEqual({ top: 12.8, bottom: 12.8 });
	expect(barsIn(log(656, 1263, 0, 1079), WIDE)).toEqual({ left: 34.5, right: 34.5 });
	expect(barsIn(log(0, 1919, 0, 809), WIDE)).toEqual({});
	expect(barsIn("", WIDE)).toEqual({});
	expect(cropOf({ bottom: 20 }, { top: 12.8, bottom: 12.8 })).toEqual({ top: 12.8, bottom: 20 });
});

test("a word that is written twice is found by how it is written", () => {
	const words = said("It was not always so before. Before that he had a friend");
	expect(writtenAt("Before", words)).toEqual([3]);
	expect(writtenAt("before", words)).toEqual([2.5]);
	expect(writtenAt("Before that", words)).toEqual([3]);
	expect(writtenAt("never", words)).toEqual([]);
});

test("lines whose words were heard wrong go over the time in which somebody speaks", () => {
	const heard = [{ text: "we", start: 1, end: 2 }, { text: "ghost", start: 2, end: 3 }, { text: "lumpy", start: 6, end: 8 }];
	const [first, second] = laidOver([{ who: "Ann", says: "we go to" }, { who: "Ben", says: "Mona now" }], heard);
	expect(first).toMatchObject({ who: "Ann", from: 1 });
	expect(first.to).toBeCloseTo(3, 1);
	// Nothing begins in the pause.
	expect(second.from).toBeGreaterThanOrEqual(6);
	expect(second.to).toBeCloseTo(8, 5);
	expect(second.words.map(({ text }) => text)).toEqual(["Mona", "now"]);
});

test("pictures change on their words, a clip plays with its own sound, and the music waits for it and goes on", () => {
	const clip = (from: number, to: number): StoryPart => ({ kind: "clip", name: "talk.mp4", ref: ref("talk.mp4"), from, to, volume: 6, said: [{ who: "Ann", words: [{ text: "Hi!", start: 0.2, end: 0.6 }] }], params: {} });
	const say = (text: string): StoryPart => ({ kind: "say", words: said(text), length: 3, voice, pause: 0.2, shots: [{ name: "a.mp4", ref: ref("a.mp4"), trim: 4, at: 0, params: {} }, { name: "b.mp4", need: "a castle", trim: 0, at: 1.5, params: {} }] });
	const parts = [say("this is how it all began"), clip(10, 12), clip(12, 13), say("and this is how it ended")];
	const story = buildStory(parts, { id: "story-x", canvas: WIDE, fps: 30, start: 0, speakers: ["Ann"], captions: true, music: { ref: ref("song.mp3"), name: "song.mp3", length: 9, from: 5, volume: -20 } });
	// No gap and no overlap on the main track.
	for (const [i, element] of story.main.entries()) expect(element.start).toBeCloseTo(i ? story.main[i - 1].start + story.main[i - 1].duration : 0, 6);
	expect(story.main.at(-1)!.start + story.main.at(-1)!.duration).toBeCloseTo(story.length, 6);
	// The second picture comes just before its word (1.5 s into the voice, which starts after 0.1 s).
	expect(story.main[1].start).toBeCloseTo(1.533, 2);
	expect(story.main[1].compound!.elements![0].text).toBe("a castle");
	expect(story.main[2]).toMatchObject({ agent_id: "story-x-clip-talk", sourceAudio: true, trimStart: 10, params: { volume: 6, fadeIn: 0.04 } });
	// Two pieces that go on from one another are not faded between.
	expect(story.main[2].params).not.toHaveProperty("fadeOut");
	expect(story.main[3].params).not.toHaveProperty("fadeIn");
	const [first, second, third] = story.music;
	expect(first).toMatchObject({ start: 0, trimStart: 5 });
	expect(first.duration).toBeCloseTo(3.3 + 0.35, 1);
	expect(second.start).toBeGreaterThan(story.times[2].to - 0.2);
	// The song is over soon after that: it starts again from where it was asked to begin.
	expect(second.trimStart).toBe(5);
	expect(third).toBeUndefined();
	expect(story.captions.map(({ caption }) => (caption!.style as Record<string, unknown>)["stroke.outer.color"]).filter((color, i, all) => color !== all[i - 1])).toEqual(["#1b2a55", "#7a3d12", "#1b2a55"]);
	expect(new Set([...story.main, ...story.music, ...story.voice].map(({ agent_id }) => agent_id)).size).toBe(story.main.length + story.music.length + story.voice.length);
});

test("a clip has whole words at its edges: one that is mostly in it is all in it, and the end of another is out", () => {
	const words = [["hello", 16.8, 17.7], ["about", 20.7, 21.1], ["everything", 21.1, 21.7], ["else", 21.7, 22.2]].map(([text, start, end]) => ({ text: String(text), start: Number(start), end: Number(end) }));
	expect(wholeWords(words, { from: 17.3, to: 21.6 })).toEqual({ from: 16.8, to: 21.7 });
	expect(wholeWords(words, { from: 17.6, to: 21.8 })).toEqual({ from: 17.7, to: 21.7 });
	expect(wholeWords(words, { from: 18, to: 20 })).toEqual({ from: 18, to: 20 });
	// Nothing would be left of it.
	expect(wholeWords(words, { from: 16.9, to: 17.05 })).toEqual({ from: 16.9, to: 17.05 });
});

test("a video that is too short for its place plays slower", () => {
	const { main } = buildStory([{ kind: "say", words: said("one two three four"), length: 2, voice, shots: [{ name: "a.mp4", ref: ref("a.mp4"), trim: 0, speed: 0.8, at: 0, params: {} }], pause: 0.2 }], { id: "s", canvas: WIDE, fps: 30, start: 0, speakers: [], captions: false });
	expect(main[0]).toMatchObject({ speed: 0.8, duration: 2.3 });
});

test("captions are as they are written, at the times they were heard at", () => {
	const at = (words: ReturnType<typeof asWritten>) => words.map(({ text, start }) => `${text} ${start.toFixed(1)}`);
	// "sope" was heard for soup, and one written word as two.
	expect(at(asWritten("by-the-way about soup, maybe".split(" "), said("by -the-way about sope maybe")))).toEqual(["by-the-way 0.0", "about 1.0", "soup, 1.5", "maybe 2.0"]);
	// "a man" was not heard, and "eh" is not written.
	expect(at(asWritten("so a man walks in".split(" "), said("so walks eh in"))).map((each) => each.split(" ")[0])).toEqual(["so", "a", "man", "walks", "in"]);
	expect(at(asWritten("well he left".split(" "), said("he left")))[0]).toBe("well 0.0");
	const all = asWritten("so a man walks in".split(" "), said("so walks eh in"));
	expect(all.every(({ start, end }, i) => end > start && (!i || start >= all[i - 1].start))).toBe(true);
});
