import { expect, test } from "bun:test";
import { audio, fixture, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { AudioTrack, CompoundElement, OverlayTrack, TScene, VideoElement, VideoTrack } from "@/timeline";
import type { FrameRate } from "opencut-wasm";
import { buildTransformFromParams } from "@/rendering";
import { applyHeld, readHeld } from "@/rendering/held";
import type { TBackground } from "@/project/types";
import { editorTimeline, fewestKeys, fileUrl, frameAt, type HandoffMedia, xmlRate } from "./editor-timeline";
import type { EditorTarget } from "./editor-targets";

type Node = { tag: string; attrs: Record<string, string>; children: Node[]; text: string };
/** A strict little reader: every tag closed in order, nothing else in it. */
function parse(xml: string): Node {
	const top: Node = { tag: "", attrs: {}, children: [], text: "" };
	const open = [top];
	const plain = (value: string) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
	for (const [, close, tag, attrs, self, content] of xml.replace(/^<\?xml.*\?>\n<!DOCTYPE xmeml>\n/, "").matchAll(/<(\/?)([\w]+)((?:\s+[\w]+="[^"<]*")*)\s*(\/?)>|([^<]+)/g)) {
		const parent = open[open.length - 1];
		if (content !== undefined) {
			if (/&(?!(?:amp|lt|gt|quot);)/.test(content)) throw new Error(`a bare & in ${content}`);
			parent.text += plain(content);
		} else if (close) {
			if (parent.tag !== tag) throw new Error(`</${tag}> closes <${parent.tag}>`);
			open.pop();
		} else {
			const node: Node = { tag, attrs: Object.fromEntries([...attrs.matchAll(/([\w]+)="([^"]*)"/g)].map(([, key, value]) => [key, plain(value)])), children: [], text: "" };
			parent.children.push(node);
			if (!self) open.push(node);
		}
	}
	expect(open).toHaveLength(1);
	return top.children[0];
}
const all = (node: Node, tag: string): Node[] => node.children.flatMap((child) => [...(child.tag === tag ? [child] : []), ...all(child, tag)]);
const at = (node: Node, path: string): Node => path.split("/").reduce((found, tag) => {
	const child = found.children.find((candidate) => candidate.tag === tag);
	if (!child) throw new Error(`no ${tag} of ${path}`);
	return child;
}, node);
const value = (node: Node, path: string) => at(node, path).text;
const param = (clip: Node, id: string) => all(clip, "parameter").find((node) => value(node, "parameterid") === id);
const keysOf = (node: Node | undefined) => node!.children.filter(({ tag }) => tag === "keyframe").map((key) => [Number(value(key, "when")), Number(value(key, "value"))]);

const FPS: FrameRate = { numerator: 30, denominator: 1 };
const NTSC: FrameRate = { numerator: 30000, denominator: 1001 };
const canvas = { width: 1080, height: 1920 };
const file = (id: string, extra: Partial<HandoffMedia> = {}): HandoffMedia => ({
	id: `media-${id}`, name: `${id}.mp4`, path: `D:\\Data\\projects\\p\\media\\media-${id}.mp4`, type: "video", width: 1920, height: 1080, seconds: 60, fps: FPS, sound: [2], audioTrack: 0, ...extra,
});
const mainTrack = (elements: VideoTrack["elements"], extra: Partial<VideoTrack> = {}): VideoTrack => ({ id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements, ...extra });
const root = (elements: VideoTrack["elements"], { overlay = [], audio: sounds = [], ...extra }: { overlay?: OverlayTrack[]; audio?: AudioTrack[] } & Partial<TScene> = {}) =>
	scene("main", { main: mainTrack(elements), overlay, audio: sounds }, extra);
function made(timeline: TScene, { scenes = [timeline], media = [file("a"), file("b")], fps = FPS, target = "premiere" as EditorTarget } = {}) {
	const { xml, left } = editorTimeline({ target, name: "My <cut> & \"more\"", root: timeline, scenes, media, fps, canvas });
	const sequence = at(parse(xml), "sequence");
	const pictures = at(sequence, "media/video").children.filter(({ tag }) => tag === "track");
	const sounds = at(sequence, "media/audio").children.filter(({ tag }) => tag === "track");
	return { xml, left, sequence, pictures, sounds, clips: pictures.flatMap((track) => track.children.filter(({ tag }) => tag === "clipitem")) };
}
const span = (clip: Node) => ["start", "end", "in", "out"].map((name) => Number(value(clip, name)));

test("a rate over 1001 is a whole timebase with ntsc, and an hour of cuts stays on its frames", () => {
	expect(xmlRate(NTSC)).toEqual({ timebase: 30, ntsc: true, exact: true });
	expect(xmlRate({ numerator: 24000, denominator: 1001 })).toEqual({ timebase: 24, ntsc: true, exact: true });
	expect(xmlRate({ numerator: 60000, denominator: 1001 })).toEqual({ timebase: 60, ntsc: true, exact: true });
	expect(xmlRate(FPS)).toEqual({ timebase: 30, ntsc: false, exact: true });
	expect(xmlRate({ numerator: 25, denominator: 2 }).exact).toBe(false);
	for (const fps of [NTSC, FPS, { numerator: 24000, denominator: 1001 }, { numerator: 60000, denominator: 1001 }]) {
		// Clips of 7 frames for an hour, placed in whole ticks as the editor does.
		const ticks = (frame: number) => Math.round((frame * fps.denominator * 120_000) / fps.numerator);
		const count = Math.floor((3600 * fps.numerator) / fps.denominator / 7);
		const elements = Array.from({ length: count }, (_, index) => ({
			...video("a", 0, 1), id: `c${index}`, startTime: ticks(index * 7), duration: ticks(index * 7 + 7) - ticks(index * 7), trimStart: ticks(3),
		})) as VideoElement[];
		const spans = made(root(elements), { fps, media: [file("a", { fps, sound: [] })] }).clips.map(span);
		expect(spans.every(([start, end, from, to], index) => start === index * 7 && end === start + 7 && from === 3 && to === 10)).toBe(true);
	}
	expect(frameAt(t(3600), NTSC)).toBe(107892);
});

test("a file's address: the drive and every sign outside ASCII encoded once", () => {
	expect(fileUrl("D:\\Video kita\\100% #1\\日本 é.mp4")).toBe("file://localhost/D%3a/Video%20kita/100%25%20%231/%E6%97%A5%E6%9C%AC%20%C3%A9.mp4");
	expect(fileUrl("/home/me/it's (1).mp4")).toBe("file://localhost/home/me/it%27s%20%281%29.mp4");
});

test("tracks go bottom to top, a file is described once, and a clip's picture and two channels move together", () => {
	const top = mainTrack([{ ...video("b", 2, 3), trimStart: t(4) }] as VideoElement[], { id: "t-over", hidden: true });
	const { sequence, pictures, sounds, clips, xml, left } = made(root([video("a", 0, 5), { ...video("a", 5, 5), id: "a2", trimStart: t(20) }] as VideoElement[], { overlay: [top] }));
	expect(value(sequence, "name")).toBe('My <cut> & "more"');
	expect(value(sequence, "duration")).toBe("300");
	expect(clips.map((clip) => value(clip, "name"))).toEqual(["a", "a", "b"]);
	expect(clips.map(span)).toEqual([[0, 150, 0, 150], [150, 300, 600, 750], [60, 150, 120, 210]]);
	expect(pictures.map((track) => value(track, "enabled"))).toEqual(["TRUE", "FALSE"]);
	expect(xml.match(/<pathurl>/g)).toHaveLength(2);
	expect(xml.match(/<file id="file-media-a"\/>/g)).toHaveLength(5);
	// Stereo: two tracks for each picture track, one per channel.
	expect(sounds.map(({ attrs }) => [attrs.currentExplodedTrackIndex, attrs.premiereTrackType])).toEqual([["0", "Stereo"], ["1", "Stereo"], ["0", "Stereo"], ["1", "Stereo"]]);
	const [first, second] = sounds.map((track) => track.children.find(({ tag }) => tag === "clipitem")!);
	expect([first, second].map((clip) => value(clip, "sourcetrack/trackindex"))).toEqual(["1", "2"]);
	const members = [clips[0], first, second].map((clip) => all(clip, "linkclipref").map(({ text: id }) => id));
	expect(members[0]).toEqual([clips[0], first, second].map(({ attrs }) => attrs.id));
	expect(members[1]).toEqual(members[0]);
	expect(members[2]).toEqual(members[0]);
	const ids = all(sequence, "clipitem").map(({ attrs }) => attrs.id);
	expect(new Set(ids).size).toBe(ids.length);
	expect(left).toEqual([]);
});

test("a landscape clip in an upright frame: its size against its own pixels, its place over the media's size", () => {
	const clip = { ...video("a", 0, 2), params: { "transform.scaleX": 2, "transform.scaleY": 2, "transform.positionX": 192, "transform.positionY": -108, "transform.rotate": 12, opacity: 0.5 } } as VideoElement;
	const { clips } = made(root([clip]));
	// 1920 wide fits 1080 at 56.25%, doubled.
	expect(value(param(clips[0], "scale")!, "value")).toBe("112.5");
	expect(value(param(clips[0], "center")!, "value/horiz")).toBe("0.1");
	expect(value(param(clips[0], "center")!, "value/vert")).toBe("-0.1");
	expect(value(param(clips[0], "rotation")!, "value")).toBe("12");
	expect(value(param(clips[0], "opacity")!, "value")).toBe("50");
	// A clip of the frame's own size and place needs no motion at all.
	expect(param(made(root([video("a", 0, 2)]), { media: [file("a", canvas)] }).clips[0], "scale")).toBeUndefined();
});

test("speed: in and out count frames after it, and a ramp keeps its part of the media at one speed", () => {
	const fast = { ...video("a", 0, 5), trimStart: t(10), retime: { rate: 2 } } as VideoElement;
	const ramp = { ...video("b", 5, 4), retime: { rate: 1, points: [{ time: t(0), rate: 1, easing: "linear" }, { time: t(8), rate: 3 }] } } as VideoElement;
	const { clips, sounds, left } = made(root([fast, ramp]));
	expect(span(clips[0])).toEqual([0, 150, 150, 300]);
	expect(value(param(clips[0], "speed")!, "value")).toBe("200");
	expect(value(param(all(sounds[0], "clipitem")[0], "speed")!, "value")).toBe("200");
	const speed = Number(value(param(clips[1], "speed")!, "value"));
	expect(speed).toBeGreaterThan(150);
	expect(speed).toBeLessThan(250);
	expect(left).toEqual([{ reason: "speed-ramp", count: 1, names: ["b"] }]);
});

test("keyframes, fades and animation presets become keys that play the same, only as many as it takes", () => {
	const moving = {
		...video("a", 0, 2), trimStart: t(1),
		animations: { "transform.positionX": { kind: "scalar", keys: [
			{ id: "k1", time: t(0), value: 0, segmentToNext: "linear", tangentMode: "flat" }, { id: "k2", time: t(1), value: 192, segmentToNext: "linear", tangentMode: "flat" },
		] } },
		params: { "animation.out": "fade", "animation.outDuration": 0.5, volume: 0, fadeIn: 1 },
	} as unknown as VideoElement;
	const { clips, sounds } = made(root([moving]));
	const center = param(clips[0], "center")!;
	const moves = center.children.filter(({ tag }) => tag === "keyframe").map((key) => [Number(value(key, "when")), Number(value(key, "value/horiz"))]);
	expect(moves).toEqual([[30, 0], [60, 0.1], [89, 0.1]]);
	const opacity = keysOf(param(clips[0], "opacity"));
	expect(opacity[0]).toEqual([30, 100]);
	expect(opacity.at(-1)![0]).toBe(89);
	expect(opacity.at(-1)![1]).toBeLessThan(25);
	expect(opacity.length).toBeLessThan(12);
	const level = keysOf(param(all(sounds[0], "clipitem")[0], "level"));
	expect(level).toEqual([[30, 0], [60, 1], [89, 1]]);
	// Between two keys a line gives every frame's value within the tolerance.
	const curve = Array.from({ length: 60 }, (_, index) => Math.sin(index / 9) * 100);
	const few = fewestKeys(curve, 0, 0.5);
	expect(few.length).toBeLessThan(45);
	for (const [index, wanted] of curve.entries()) {
		const next = few.findIndex(({ frame }) => frame >= index), b = few[next], a = few[Math.max(0, next - 1)];
		expect(Math.abs((a.frame === b.frame ? b.value : a.value + ((b.value - a.value) * (index - a.frame)) / (b.frame - a.frame)) - wanted)).toBeLessThanOrEqual(0.5);
	}
});

test("what does not go along is listed, with a marker where it stood; notes become markers", () => {
	const timeline = fixture()[0];
	const caption = { ...text("line", 0, 1), caption: { words: [] } };
	timeline.tracks.overlay.unshift({ id: "caps", name: "Captions", type: "text", hidden: false, elements: [caption] } as unknown as OverlayTrack);
	timeline.tracks.main.elements[0] = { ...video("a", 0, 10), effects: [{ id: "e", type: "blur", params: {}, enabled: true }], params: { blendMode: "hue" } } as VideoElement;
	timeline.bookmarks = [{ time: t(4), note: "Chapter: Two\nmore" }, { time: t(5), note: "done", resolved: true }];
	const { left, sequence } = made(timeline, { media: [file("a"), file("music", { type: "audio", name: "music.opus", path: "D:/m/media-music.opus" })] });
	expect(Object.fromEntries(left.map(({ reason, count }) => [reason, count]))).toEqual({ effects: 1, blend: 1, graphics: 1, text: 1, captions: 1, format: 1 });
	expect(left.find(({ reason }) => reason === "text")?.names).toEqual(["title"]);
	expect(sequence.children.filter(({ tag }) => tag === "marker").map((mark) => [value(mark, "name"), value(mark, "in"), value(mark, "out")])).toEqual([["Chapter: Two", "120", "-1"], ["box", "30", "150"], ["title", "60", "150"]]);
	const behind = (background: TBackground) => editorTimeline({ target: "premiere", name: "x", root: root([video("a", 0, 1)] as VideoElement[]), scenes: [], media: [file("a")], fps: FPS, canvas, background }).left.map(({ reason }) => reason);
	expect([{ type: "blur", blurIntensity: 9 } as const, { type: "color", color: "#203040" } as const, { type: "color", color: "#000000" } as const].map(behind)).toEqual([["background"], ["background"], []]);
});

test("a clip held by hand moves there as it does here", () => {
	const still = made(root([video("a", 0, 2)] as VideoElement[])).clips[0];
	const held = made(root([{ ...video("a", 0, 2), params: { "held.like": "walk" } } as VideoElement])).clips[0];
	expect(all(still, "keyframe")).toHaveLength(0);
	for (const id of ["center", "rotation", "scale"]) expect(all(param(held, id)!, "keyframe").length).toBeGreaterThan(10);
	// At a second it stands where the frame of the export shows it.
	const [when, turned] = keysOf(param(held, "rotation"))[5];
	const drawn = applyHeld({ transform: buildTransformFromParams({ params: {} }), settings: readHeld({ "held.like": "walk" }), seconds: when / 30, canvas });
	expect(Math.abs(turned)).toBeCloseTo(Math.abs(drawn.rotate), 1);
});

test("a clip without its file, and a sound of another track of a recording", () => {
	const { left, clips } = made(root([video("gone", 0, 1), video("a", 1, 1)] as VideoElement[]), { media: [file("a", { sound: [2, 1, 2], audioTrack: 1 })] });
	expect(left).toEqual([{ reason: "missing", count: 1, names: ["gone"] }]);
	expect(clips).toHaveLength(1);
	const heard = made(root([video("a", 0, 1)]), { media: [file("a", { sound: [2, 1, 2], audioTrack: 1 })] });
	expect(heard.sounds.map(({ attrs }) => attrs.premiereTrackType)).toEqual(["Mono"]);
	expect(value(all(heard.sounds[0], "clipitem")[0], "sourcetrack/trackindex")).toBe("3");
});

test("Resolve gets a track for each channel, without Premiere's marks", () => {
	const music: AudioTrack = { id: "t-music", name: "Music", type: "audio", muted: true, elements: [{ ...audio("music", 0, 2, -6) }] };
	const { xml, sounds } = made(root([video("a", 0, 2)], { audio: [music] }), { target: "resolve", media: [file("a"), file("music", { type: "audio", sound: [1] })] });
	expect(xml).not.toContain("xploded");
	expect(xml).not.toContain("premiereChannelType");
	expect(sounds).toHaveLength(3);
	expect(sounds.map((track) => value(track, "enabled"))).toEqual(["TRUE", "TRUE", "FALSE"]);
	expect(Number(value(param(all(sounds[2], "clipitem")[0], "level")!, "value"))).toBeCloseTo(0.5012, 3);
});

test("a compound clip is a sequence of its own, written once, and never holds itself", () => {
	const inner = scene("inner", { main: mainTrack([video("b", 0, 4)]), overlay: [], audio: [] }, { kind: "compound" });
	const compound = (id: string, start: number) => ({ ...video(id, start, 2), type: "compound", sceneId: "inner", mediaId: undefined, trimStart: t(1) }) as unknown as CompoundElement;
	const timeline = root([compound("c1", 0), compound("c2", 2)]);
	const { xml, clips, left } = made(timeline, { scenes: [timeline, inner] });
	expect(xml.match(/<sequence id="sequence-inner"[^/]*?>/g)).toHaveLength(1);
	expect(xml.match(/<sequence id="sequence-inner"\/>/g)).toHaveLength(5);
	expect(clips.map(span)).toEqual([[0, 60, 30, 90], [60, 120, 30, 90]]);
	expect(left).toEqual([]);
	inner.tracks.main.elements.push({ ...compound("self", 4) });
	expect(made(timeline, { scenes: [timeline, inner] }).left).toEqual([{ reason: "missing", count: 1, names: ["self"] }]);
});

test("a hidden track is silent there as here, but every angle of a multicam clip is heard", () => {
	const over = (id: string, elements: VideoTrack["elements"], hidden: boolean): OverlayTrack => ({ ...mainTrack(elements, { hidden }), id, name: id }) as OverlayTrack;
	const flags = ({ pictures, sounds }: { pictures: Node[]; sounds: Node[] }) => [pictures, sounds].map((tracks) => tracks.map((track) => value(track, "enabled")));
	expect(flags(made(root([video("a", 0, 2)], { overlay: [over("t-b", [video("b", 0, 2)], true)] })))).toEqual([["TRUE", "FALSE"], ["TRUE", "TRUE", "FALSE", "FALSE"]]);

	const angles = (firstMuted: boolean) => {
		const inner = scene("inner", { main: mainTrack([]), overlay: [over("t-a", [video("a", 0, 4)], false), over("t-b", [video("b", 0, 4)], false)].map((track, i) => ({ ...track, muted: i === 0 && firstMuted }) as OverlayTrack), audio: [] }, { kind: "compound", multicam: { angles: ["t-a", "t-b"] } });
		const timeline = root([{ ...video("c", 0, 2), type: "compound", sceneId: "inner", mediaId: undefined, angle: "t-a" } as unknown as CompoundElement]);
		const nested = all(made(timeline, { scenes: [timeline, inner] }).sequence, "sequence").find(({ children }) => children.length > 0)!;
		return flags({ pictures: at(nested, "media/video").children.filter(({ tag }) => tag === "track"), sounds: at(nested, "media/audio").children.filter(({ tag }) => tag === "track") });
	};
	// The tracks go bottom to top: b, which the piece does not show, then a.
	expect(angles(false)).toEqual([["FALSE", "TRUE"], ["TRUE", "TRUE", "TRUE", "TRUE"]]);
	expect(angles(true)).toEqual([["FALSE", "TRUE"], ["TRUE", "TRUE", "FALSE", "FALSE"]]);
});

test("a changed pitch is listed with the sound effects, as the other editor plays the sound as it was recorded", () => {
	const pitched = (pitch: number) => made(root([{ ...video("a", 0, 1), params: { pitch } } as VideoElement])).left;
	expect(pitched(3)).toEqual([{ reason: "sound-effects", count: 1, names: ["a"] }]);
	expect(pitched(0)).toEqual([]);
});
