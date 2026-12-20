import { expect, test } from "bun:test";
import type { SourceWord } from "@/media/words";
import type { TextElement, TimelineElement, TScene } from "@/timeline";
import { allElements, allTracks, audio, rect, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { TICKS_PER_SECOND } from "@/wasm";
import { LINE, project, say, voiceClip } from "./__tests__/voice-fixtures";
import { movementsOf } from "./key-times";
import { replaceVoice } from "./replace-voice";
import { voiceMap } from "./time-map";

const fps = { numerator: 30, denominator: 1 };
const FRAME = TICKS_PER_SECOND / 30;
const old = say(LINE);
/** Read slower, with a breath before "his". */
const slower = say(LINE, { step: 0.6, pauses: { 5: 0.8 } });

const key = (time: number, value: number, id = `k${time}`) => ({ id, time: t(time), value, segmentToNext: "linear" as const, tangentMode: "flat" as const });
const keyed = <T extends TimelineElement>(element: T, path: string, ...keys: ReturnType<typeof key>[]): T => ({ ...element, animations: { [path]: { keys } } });
const keySeconds = (element: TimelineElement, path: string) => (element.animations![path] as { keys: { time: number }[] }).keys.map(({ time }) => Math.round((time / TICKS_PER_SECOND) * 1000) / 1000);

const words: Record<string, SourceWord[]> = { old, new: slower };
const replace = (scenes: TScene[], more: Partial<Parameters<typeof replaceVoice>[0]> = {}) => replaceVoice({
	scenes, sceneId: "main", old: ["voice"], recordings: [{ mediaId: "new", duration: 9, words: slower }], wordsOf: (id) => words[id], fps, ...more,
});
const clip = (scenes: readonly TScene[], id: string) => scenes.flatMap((each) => allElements(allTracks(each.tracks))).find((element) => element.id === id)!;
const span = (element: TimelineElement) => [element.startTime / TICKS_PER_SECOND, (element.startTime + element.duration) / TICKS_PER_SECOND];
const near = (value: number) => expect.closeTo(value, 1);
/** The start of a word in each voice. */
const at = (word: string, voice = slower) => voice[LINE.split(" ").indexOf(word)].start;

test("a word goes to itself, what is close to it stays close, and only the middle of a pause gives", () => {
	const map = voiceMap({ old: say("one two", { pauses: { 1: 0.9 } }), next: say("one two", { pauses: { 1: 2.9 } }), matches: [{ old: 0, next: 0 }, { old: 1, next: 1 }], frame: FRAME }).exact;
	const moved = (seconds: number, side?: "before" | "after") => Math.round((map.at(seconds * TICKS_PER_SECOND, side) / TICKS_PER_SECOND) * 1000) / 1000;
	expect([0, 0.2, 0.4].map((time) => moved(time))).toEqual([0, 0.2, 0.4]);
	expect(moved(1.4)).toBe(3.4);
	// A cut three frames before the word, and one just after the last.
	expect(moved(1.3)).toBe(3.3);
	expect(moved(0.5)).toBe(0.5);
	expect(moved(0.9)).toBe(1.9);
	expect(moved(10)).toBe(12);
	// The voice says it later, the intro before it stays.
	const late = voiceMap({ old: say("one two", { start: 20 }), next: say("one two", { start: 20.4 }), matches: [{ old: 0, next: 0 }, { old: 1, next: 1 }], frame: FRAME }).exact;
	expect(late.at(t(10))).toBe(t(10));
	expect(late.at(t(20))).toBeCloseTo(t(20.4), 0);
	// Words that ran together now have a pause between them: a cut there goes to the word it starts.
	const open = voiceMap({ old: [{ text: "one", start: 0, end: 1 }, { text: "two", start: 1, end: 2 }], next: [{ text: "one", start: 0, end: 1 }, { text: "two", start: 1.6, end: 2.6 }], matches: [{ old: 0, next: 0 }, { old: 1, next: 1 }], frame: FRAME }).exact;
	expect([open.at(t(1), "before"), open.at(t(1), "after")]).toEqual([t(1), t(1.6)]);
});

test("a long movement runs more evenly than the words, and is never far from them", () => {
	// Slower, with every other word a little late, as people talk.
	const next = say(LINE, { step: 0.6 }).map((word, i) => ({ ...word, start: word.start + (i % 2 ? 0.08 : 0) }));
	const { exact, even } = voiceMap({ old, next, matches: old.map((_, i) => ({ old: i, next: i })), frame: FRAME });
	const moments = Array.from({ length: 121 }, (_, i) => t(i * 0.05));
	const speeds = ({ at: where }: typeof exact) => moments.slice(1).map((time, i) => (where(time) - where(moments[i])) / (time - moments[i]));
	const jerks = (map: typeof exact) => speeds(map).reduce((sum, speed, i, all) => sum + (i ? Math.abs(speed - all[i - 1]) : 0), 0);
	for (const time of moments) expect(Math.abs(even.at(time) - exact.at(time))).toBeLessThanOrEqual(t(0.12) + 1);
	expect(Math.min(...speeds(even))).toBeGreaterThan(0);
	expect(jerks(even)).toBeLessThan(jerks(exact) / 3);
});

test("pictures, texts, sounds and notes follow the words, with no gap between pictures", () => {
	const scenes = [project({
		main: [
			{ ...video("baker", 0, at("his", old)), trimEnd: t(10) } as TimelineElement,
			{ ...video("shop", at("his", old), 2), trimEnd: t(10) } as TimelineElement,
			{ ...rect("end", at("his", old) + 2, 3) } as unknown as TimelineElement,
		],
		texts: [text("label", at("little", old), 0.9)],
		sounds: [audio("pop", at("little", old) - 0.1, 0.3)], music: [{ ...audio("music", 0, 7.5), trimEnd: t(60) } as TimelineElement],
	}, { bookmarks: [{ id: "note", time: t(at("shop", old)), elementIds: ["voice"] }, { id: "start", time: t(0) }] })];
	const { scenes: [main], scenes: after, told } = replace(scenes);
	const [baker, shop, end] = main.tracks.main.elements;
	expect(span(baker)).toEqual([0, near(at("his"))]);
	expect(shop.startTime as number).toBe(baker.startTime + baker.duration);
	expect(end.startTime as number).toBe(shop.startTime + shop.duration);
	for (const { startTime, duration } of main.tracks.main.elements) expect([startTime % FRAME, duration % FRAME]).toEqual([0, 0]);
	expect(span(clip(after, "label"))[0]).toBeCloseTo(at("little"), 1);
	// The sound is as far before its word as it was, and as long.
	expect(span(clip(after, "pop"))[0]).toBeCloseTo(at("little") - 0.1, 1);
	expect(clip(after, "pop").duration).toBe(t(0.3));
	// What comes after the voice moves by as much as the voice got longer, and the music still ends with it.
	const longer = slower.at(-1)!.end - old.at(-1)!.end;
	expect(span(clip(after, "music"))).toEqual([0, near(7.5 + longer)]);
	expect(main.bookmarks[1].time).toBe(t(0));
	expect(main.bookmarks[0].time / TICKS_PER_SECOND).toBeCloseTo(at("shop"), 1);
	// The new recording is where the old one was, under its name, and the note on it stays on it.
	const voice = main.tracks.audio[0].elements;
	expect(voice).toMatchObject([{ id: told.voice[0], agentId: "voice", mediaId: "new", startTime: 0 }]);
	expect(main.bookmarks[0].elementIds).toEqual(told.voice);
	expect(told).toMatchObject({ seconds: [5.9, near(7.88)], changed: [], moreChanged: 0, shortened: [], slowed: [], ranOut: [], shared: [], captions: 0 });
});

test("footage that runs out plays slower, a sound ends where it ends, and a clip with no room left is told", () => {
	const scenes = [project({
		main: [video("short", 0, at("his", old)), { ...video("rest", at("his", old), 3.5), trimEnd: t(9) } as TimelineElement],
		sounds: [{ ...audio("bed", 0, 6), trimEnd: t(0.5) } as TimelineElement],
	})];
	const { scenes: after, told } = replace(scenes);
	const short = clip(after, "short");
	expect(span(short)[1]).toBeCloseTo(at("his"), 1);
	expect(told.slowed).toEqual([{ id: "short", speed: near(at("his", old) / at("his")) }]);
	expect((short as { retime?: { rate: number } }).retime!.rate).toBeCloseTo(at("his", old) / at("his"), 1);
	expect(short.trimEnd).toBe(t(0));
	expect(told.ranOut).toEqual(["bed"]);
	expect(span(clip(after, "bed"))).toEqual([0, 6.5]);
	// "little shop" is not said any more: its picture has next to no room.
	const without = say(LINE.replace("little shop ", ""));
	const cut = replace([project({ main: [rect("a", 0, at("little", old)), rect("gone", at("little", old), 1), rect("b", at("before", old), 2)] as unknown as TimelineElement[] })], { recordings: [{ mediaId: "new", duration: 9, words: without }] });
	expect(cut.told.shortened).toEqual(["gone"]);
	expect(cut.told.changed).toEqual([{ at: near(3), was: "little shop", now: "" }]);
	expect(clip(cut.scenes, "gone").duration).toBeGreaterThanOrEqual(FRAME);
	expect(clip(cut.scenes, "b").startTime as number).toBe(clip(cut.scenes, "gone").startTime + clip(cut.scenes, "gone").duration);
});

test("a movement keeps its pace and goes with its word, slow ones stretch, and footage keeps its own keyframes", () => {
	const hit = at("his", old), path = "transform.positionY";
	// Wind-up, hit on "his", swing after it; then still until a second one on "wakes".
	const swings = [key(1.7, 0), key(2.1, -20), key(hit, 100), key(2.8, 80), key(3, 90), key(at("wakes", old), 90), key(at("wakes", old) + 0.2, 0)];
	const shape = keyed(rect("shape", 0, 6.5) as unknown as TimelineElement, path, ...swings);
	const drift = keyed(rect("drift", 0, 6.5) as unknown as TimelineElement, "opacity", key(0, 0), key(6.5, 1));
	const footage = keyed({ ...video("film", 0, 6.5), trimEnd: t(9) } as TimelineElement, "opacity", key(hit, 1), key(hit + 1, 0));
	const { scenes: after, told } = replace([project({ main: [footage], shapes: [shape] }), scene("other", project({}).tracks)]);
	const times = keySeconds(clip(after, "shape"), path);
	expect(times[2]).toBeCloseTo(at("his"), 1);
	// The same steps between the keys of one movement; only the still stretch got longer.
	const steps = (list: number[]) => list.slice(1).map((time, i) => Math.round((time - list[i]) * 100) / 100);
	expect(steps(times.slice(0, 5))).toEqual(steps(swings.slice(0, 5).map(({ time }) => time / TICKS_PER_SECOND)));
	expect(times[5]).toBeCloseTo(at("wakes"), 1);
	expect(times[6] - times[5]).toBeCloseTo(0.2, 2);
	expect(keySeconds(clip(after, "film"), "opacity")).toEqual([hit, hit + 1]);
	expect(told.keys).toBe(swings.length);
	const slow = replace([project({ shapes: [drift] })]);
	expect(keySeconds(clip(slow.scenes, "drift"), "opacity")).toEqual([0, near(6.5 + slower.at(-1)!.end - old.at(-1)!.end)]);
	// Keys on every frame are no movement of their own: they go on running with the words, in order.
	const dense = keyed(rect("dense", 0, 6) as unknown as TimelineElement, "opacity", ...Array.from({ length: 180 }, (_, i) => key(i / 30, i % 7)));
	expect(movementsOf(dense.animations)).toEqual([]);
	const run = keySeconds(clip(replace([project({ shapes: [dense] })]).scenes, "dense"), "opacity");
	expect(run.every((time, i) => i === 0 || time > run[i - 1])).toBe(true);
	expect(run[75]).toBeCloseTo(at("his"), 1);
});

test("a clip that moves all the time goes on moving until its end, and a quick pop keeps its pace", () => {
	const path = "transform.positionY", start = at("his", old), length = 1.6;
	/** Where the keys of a clip on "his" go, and how long it is then. */
	const played = (seconds: number, ...keys: ReturnType<typeof key>[]) => {
		const after = clip(replace([project({ shapes: [keyed(rect("shape", start, seconds) as unknown as TimelineElement, path, ...keys)] })]).scenes, "shape");
		return { keys: keySeconds(after, path), end: after.duration / TICKS_PER_SECOND };
	};
	const steps = (list: number[]) => list.slice(1).map((time, i) => time - list[i]);
	const every = (from: number, to: number) => Array.from({ length: Math.round((to - from) * 10) + 1 }, (_, i) => key(from + i / 10, i % 2 ? i : -i));
	const whole = played(length, ...every(0, length));
	expect(whole.end).toBeGreaterThan(length + 0.3);
	expect(whole.keys.at(-1)).toBeCloseTo(whole.end, 2);
	// No step stands out: the extra time is spread over all of them.
	expect(Math.max(...steps(whole.keys))).toBeLessThan(0.1 * 2);
	expect(Math.min(...steps(whole.keys))).toBeGreaterThan(0.1);
	// Next to no stillness at its end, or at its start, changes nothing about that.
	const early = played(length, ...every(0, length - 0.2)), late = played(length, ...every(0.2, length));
	expect(early.end - early.keys.at(-1)!).toBeLessThan(0.4);
	expect(late.keys[0]).toBeLessThan(0.4);
	// A pop of a third of a second is as quick as it was, also when the clip is nothing else.
	expect(played(length, key(0, 0), key(0.3, 100)).keys).toEqual([0, 0.3]);
	expect(played(0.4, key(0, 0), key(0.4, 100)).keys).toEqual([0, 0.4]);
});

const caption = (id: string, from: number, to: number, more: Partial<TextElement> = {}, spell: Record<string, string> = {}): TimelineElement => {
	const shown = old.slice(from, to), start = shown[0].start, end = old[to]?.start ?? shown.at(-1)!.end;
	const own = shown.map((word) => ({ text: spell[word.text] ?? word.text, start: word.start - start, end: word.end - start, ...(word.text === "baker" && { highlight: true }) }));
	return { ...text(id, start, end - start), params: { content: own.map((word) => word.text).join(" ") }, caption: { approximate: false, words: own }, captionOf: "voice", ...more } as TimelineElement;
};

test("captions show the new words at their times, keep how the person wrote a word, and go when theirs are not said", () => {
	const captions = [caption("c1", 0, 4, {}, { baker: "BAKER" }), caption("c2", 4, 8, { params: { content: "opens his\nlittle shop" } }), caption("c3", 8, 10), caption("c4", 10, 12)];
	const { scenes: after, told } = replace([project({ texts: captions })]);
	expect(span(clip(after, "c2"))).toEqual([near(at("opens")), near(at("before"))]);
	expect(clip(after, "c2").params.content).toBe("opens his\nlittle shop");
	const first = clip(after, "c1") as TextElement;
	expect(first.startTime + first.duration).toBe(clip(after, "c2").startTime);
	expect(first.caption!.words[3]).toEqual({ text: "BAKER", start: near(at("baker")), end: near(at("baker") + 0.48), highlight: true });
	expect(first.captionOf).toBe(told.voice[0]);
	expect(told).toMatchObject({ captions: 4, reworded: 0, captionsGone: [] });

	const said = say("every morning the young baker opens his tiny bakery wakes up");
	const other = replace([project({ texts: captions })], { recordings: [{ mediaId: "new", duration: 9, words: said }] });
	const shows = (scenes: TScene[]) => ["c1", "c2", "c3", "c4"].map((id): unknown => clip(scenes, id)?.params.content);
	expect(shows(other.scenes)).toEqual(["every morning the young BAKER", "opens his tiny", "bakery", "wakes up"]);
	expect(other.told).toMatchObject({ captions: 4, reworded: 3, captionsGone: [] });
	const fewer = replace([project({ texts: captions })], { recordings: [{ mediaId: "new", duration: 9, words: say("so every morning the baker opens his little shop wakes up okay") }] });
	expect(shows(fewer.scenes)).toEqual(["so every morning the BAKER", "opens his\nlittle shop", undefined, "wakes up okay"]);
	expect(fewer.told.captionsGone).toEqual(["before anyone"]);
	expect(other.told.changed.map(({ was, now }) => [was, now])).toEqual([["", "young"], ["little shop before anyone", "tiny bakery"]]);
});

test("what is inside a compound follows too, unless it is shown twice", () => {
	const inner = scene("inner", project({ texts: [caption("c2", 4, 8)].map((each) => ({ ...each, startTime: t(old[4].start - 1) })), voice: [], shapes: [rect("mark", at("shop", old) - 1, 0.5)] as unknown as TimelineElement[] }).tracks, { kind: "compound" });
	const compound = (id: string, start: number) => ({ id, type: "compound", name: id, sceneId: "inner", startTime: t(start), duration: t(3.5), trimStart: t(0), trimEnd: t(0), params: {} }) as unknown as TimelineElement;
	const one = replace([project({ main: [compound("box", 1)] }), inner]);
	const start = clip(one.scenes, "box").startTime / TICKS_PER_SECOND;
	expect(start + span(clip(one.scenes, "mark"))[0]).toBeCloseTo(at("shop"), 1);
	expect(start + span(clip(one.scenes, "c2"))[0]).toBeCloseTo(at("opens"), 1);
	const two = replace([project({ main: [compound("box", 1), compound("again", 20)] }), inner]);
	expect(clip(two.scenes, "mark")).toEqual(clip([inner], "mark"));
	expect(two.told.shared).toContain("box");
});

test("recordings of single lines take the old pauses between them, and a pause left open on purpose stays open", () => {
	const [a, b] = [LINE.split(" ").slice(0, 6).join(" "), LINE.split(" ").slice(6).join(" ")];
	words.a = say(a);
	words.b = say(b);
	const lines = project({ voice: [voiceClip("v-1", 0, 3, "a"), voiceClip("v-2", 5, 3, "b")], main: [rect("gag", 3, 2), rect("then", 5, 3)] as unknown as TimelineElement[] });
	const [newA, newB] = [say(a, { start: 1, step: 0.6 }), say(b, { start: 0.7, step: 0.4 })];
	const take = replace([lines], { old: ["v-1", "v-2"], recordings: [{ mediaId: "new-a", duration: 6, words: newA }, { mediaId: "new-b", duration: 5, words: newB }] });
	const voice = take.scenes[0].tracks.audio[0].elements;
	expect(voice.map(({ agentId }) => agentId)).toEqual(["v-1", "v-2"]);
	// Each starts a little before its first word; the silence of the recording before that is left out.
	expect(voice[0].trimStart / TICKS_PER_SECOND).toBeCloseTo(1, 1);
	const firstEnds = newA.at(-1)!.end - newA[0].start, pause = 5 - words.a.at(-1)!.end;
	expect(voice[1].startTime / TICKS_PER_SECOND + newB[0].start - voice[1].trimStart / TICKS_PER_SECOND).toBeCloseTo(firstEnds + pause, 1);
	expect(clip(take.scenes, "gag").duration).toBeGreaterThan(t(1.9));
	// Read in one go: cut there, so the gag keeps its time.
	const whole = replace([lines], { old: ["v-1", "v-2"], recordings: [{ mediaId: "new", duration: 9, words: say(LINE) }] });
	const pieces = whole.scenes[0].tracks.audio[0].elements;
	expect(pieces.map(({ agentId }) => agentId)).toEqual(["v-1", "v-2"]);
	expect(pieces[1].startTime).toBeGreaterThanOrEqual(pieces[0].startTime + pieces[0].duration);
	expect(span(clip(whole.scenes, "gag"))).toEqual([3, 5]);
});

test("a new voice that is on the timeline already stays there, and captions can stand for the old one", () => {
	const scenes = [project({ texts: [caption("c1", 0, 6, { captionOf: undefined }), caption("c2", 6, 12, { captionOf: undefined })], shapes: [rect("mark", at("shop", old), 1)] as unknown as TimelineElement[], voice: [voiceClip("take", 0, 9, "new")] })];
	const { scenes: after, told } = replace(scenes, { old: ["c1", "c2"], recordings: undefined, placed: ["take"] });
	expect(told.voice).toEqual(["take"]);
	expect(clip(after, "take")).toEqual(clip(scenes, "take"));
	expect(span(clip(after, "mark"))[0]).toBeCloseTo(at("shop"), 1);
	expect(span(clip(after, "c2"))[0]).toBeCloseTo(at("little"), 1);
	// Named to stay where it is.
	expect(clip(replace(scenes, { old: ["c1", "c2"], recordings: undefined, placed: ["take"], keep: ["mark"] }).scenes, "mark")).toEqual(clip(scenes, "mark"));
});

test("an edit made before there was a voice ends with the recording, not at its last word", () => {
	const last = old[old.length - 1].end;
	const scenes = [project({ texts: [caption("c1", 0, 12, { captionOf: undefined, duration: t(last) })], shapes: [rect("picture", 0, last)] as unknown as TimelineElement[], voice: [] })];
	const { scenes: after } = replace(scenes, { old: ["c1"] });
	const voice = after[0].tracks.audio.flatMap(({ elements }) => elements)[0], end = voice.startTime + voice.duration;
	expect(end).toBeGreaterThan(t(slower[slower.length - 1].end + 0.1));
	// No frame of the video is left without them.
	for (const id of ["picture", "c1"]) {
		const { startTime, duration } = clip(after, id);
		expect(startTime + duration).toBeGreaterThanOrEqual(end);
		expect(startTime + duration).toBeLessThan(end + FRAME);
	}
});

test("nothing changes when the voices cannot be lined up, words are missing or a clip is locked", () => {
	const scenes = [project({ shapes: [rect("mark", at("shop", old), 1)] as unknown as TimelineElement[] })];
	expect(() => replace(scenes, { recordings: [{ mediaId: "new", duration: 9, words: say("a wholly different story about two ships at sea tonight") }] })).toThrow("it reads another script");
	expect(() => replace(scenes, { wordsOf: () => undefined })).toThrow("voice has no words with their times");
	const locked = [project({ shapes: [{ ...rect("mark", at("shop", old), 1), locked: true }] as unknown as TimelineElement[] })];
	expect(() => replace(locked)).toThrow("locked: mark");
	expect(replace(locked, { keep: ["mark"] }).told.moved).toBe(0);
});
