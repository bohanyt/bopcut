import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import type { MediaAsset } from "@/media/types";
import { audio, fixture, scene, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement } from "@/timeline";
import { checkBeforeExport } from "./check-before-export";

const measure = createCanvas(1, 1).getContext("2d") as unknown as CanvasRenderingContext2D;
const asset = (id: string, extra: Partial<MediaAsset> = {}) => ({ id, name: id, type: "video", ...extra }) as MediaAsset;
const placed = (id: string, start: number, length: number, params: Record<string, number | string>) =>
	({ ...text(id, start, length), params: { content: "Hello there", fontSize: 6, ...params } }) as TextElement;

test("offline media first, then gaps on Main, cut words and badly placed text by time (#1732)", () => {
	const [root] = fixture();
	root.tracks.main.elements = [video("a", 0, 4), video("b", 5, 3)];
	root.tracks.audio = [{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: [{ ...audio("voice", 2, 1, 0), trimStart: 0 as never }] }];
	root.tracks.overlay = [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [
		placed("outside", 6, 1, { "transform.positionX": 700 }),
		placed("edge", 1, 1, { "transform.positionY": -165 }),
		placed("fine", 3, 1, {}),
	] }];
	const checks = checkBeforeExport({
		root, scenes: [root], measure,
		assets: [asset("media-a"), asset("media-b"), asset("media-voice", { type: "audio", words: [{ text: "cut", start: 0.8, end: 1.3 }] })],
		missing: new Set(["media-b"]),
		canvas: { width: 640, height: 360 },
	});
	expect(checks).toEqual([
		{ kind: "offline", at: 5, elementId: "b", name: "media-b" },
		{ kind: "text-at-edge", at: 1, elementId: "edge" },
		{ kind: "cut-word", at: 3, elementId: "voice", word: "cut" },
		{ kind: "gap", at: 4, to: 5 },
		{ kind: "text-outside", at: 6, elementId: "outside" },
	]);
});

test("an online video still in its light copy is named once, after offline media (#2053)", () => {
	const [root] = fixture();
	root.tracks.main.elements = [video("a", 0, 2), { ...video("a2", 2, 2), mediaId: "media-a" } as never, video("b", 4, 2)];
	root.tracks.audio = [];
	root.tracks.overlay = [];
	const light = { url: "https://youtu.be/abc", larger: { width: 1920, height: 1080 } };
	const check = (missing: string[], more: Partial<MediaAsset>) => checkBeforeExport({
		root, scenes: [root], measure, assets: [asset("media-a", more), asset("media-b")], missing: new Set(missing), canvas: { width: 640, height: 360 },
	});
	expect(check(["media-b"], { light })).toEqual([
		{ kind: "offline", at: 4, elementId: "b", name: "media-b" },
		{ kind: "light", at: 0, elementId: "a", name: "media-a" },
	]);
	expect(check(["media-a"], { light })).toEqual([{ kind: "offline", at: 0, elementId: "a", name: "media-a" }]);
	expect(check([], {})).toEqual([]);
});

test("on a tall frame, text where an app's buttons sit is named; an empty timeline has nothing", () => {
	const root = scene("main", {
		// Small and well inside the frame, so a font that measures larger elsewhere still keeps it in.
		overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [placed("low", 0, 2, { fontSize: 3, "transform.positionY": 650 })] }],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("a", 0, 2)] },
		audio: [],
	});
	const canvas = { width: 1080, height: 1920 };
	expect(checkBeforeExport({ root, scenes: [root], assets: [asset("media-a")], missing: new Set(), canvas, measure }))
		.toEqual([{ kind: "text-under-buttons", at: 0, elementId: "low", side: "bottom" }]);
	// The buttons on the right start below the upper part of the frame: text that far right is under them in the middle, not up there. Short, so it stays inside with any font.
	const wide = (positionY: number) => {
		const at = scene("main", { ...root.tracks, overlay: [{ ...root.tracks.overlay[0], elements: [placed("wide", 0, 2, { content: "Hi", fontSize: 3, "transform.positionX": 440, "transform.positionY": positionY })] } as never] });
		return checkBeforeExport({ root: at, scenes: [at], assets: [asset("media-a")], missing: new Set(), canvas, measure });
	};
	expect(wide(200)).toEqual([{ kind: "text-under-buttons", at: 0, elementId: "wide", side: "right" }]);
	expect(wide(-470)).toEqual([]);
	expect(wide(-840)).toEqual([{ kind: "text-under-buttons", at: 0, elementId: "wide", side: "top" }]);
	const empty = scene("main", { overlay: [], main: { ...root.tracks.main, elements: [] }, audio: [] });
	expect(checkBeforeExport({ root: empty, scenes: [empty], assets: [], missing: new Set(), canvas, measure })).toEqual([]);
});

test("an agent's edit the person has not answered, or rejected without it being undone yet, is a finding; an answered one is not", () => {
	const root = scene("main", { overlay: [], main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("a", 0, 4)] }, audio: [] });
	const at = (seconds: number, more: object) => ({ time: seconds * 120_000, note: `note ${seconds}`, author: "agent", ...more });
	root.bookmarks = [at(1, { review: "open" }), at(2, { review: "rejected" }), at(3, { review: "kept", resolved: true }), at(3.5, {}), at(9, { review: "open" })] as never;
	expect(checkBeforeExport({ root, scenes: [root], assets: [asset("media-a")], missing: new Set(), canvas: { width: 640, height: 360 }, measure })).toEqual([
		{ kind: "review", at: 1, note: "note 1" }, { kind: "rejected", at: 2, note: "note 2" }, { kind: "review", at: 4, note: "note 9" },
	]);
});

test("a finding inside a compound clip names the compound clip, which Go there selects", () => {
	const [root] = fixture();
	root.tracks.overlay = [];
	root.tracks.audio = [];
	root.tracks.main.elements = [{ ...root.tracks.main.elements[0], type: "compound", id: "parent", sceneId: "nested", name: "Parent" } as never];
	const nested = scene("nested", { overlay: [], main: { ...root.tracks.main, elements: [video("inner", 0, 10)] }, audio: [] }, { kind: "compound" } as never);
	const checks = checkBeforeExport({ root, scenes: [root, nested], measure, assets: [asset("media-inner")], missing: new Set(["media-inner"]), canvas: { width: 640, height: 360 } });
	expect(checks).toEqual([{ kind: "offline", at: 0, elementId: "parent", name: "media-inner" }]);
});

test("a song longer than the clips leaves an end with only sound; trimmed to them, or a sound-only timeline, has none", () => {
	const song = (length: number) => [{ id: "t-song", name: "Song", type: "audio" as const, muted: false, elements: [audio("song", 0, length)] }];
	const root = scene("main", {
		overlay: [],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("a", 0, 8), video("b", 8, 8)] },
		audio: song(60),
	});
	const check = (tracks: Partial<typeof root.tracks>) => {
		const at = { ...root, tracks: { ...root.tracks, ...tracks } };
		// Only this finding: where text sits depends on the fonts a machine has.
		return checkBeforeExport({ root: at, scenes: [at], assets: [asset("media-a"), asset("media-b")], missing: new Set(), canvas: { width: 1080, height: 1920 }, measure })
			.filter(({ kind }) => kind === "empty-end");
	};
	expect(check({})).toEqual([{ kind: "empty-end", at: 16, to: 60 }]);
	// A title over the end counts as something to see.
	expect(check({ overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [placed("end", 16, 44, {})] }] })).toEqual([]);
	expect(check({ audio: song(16) })).toEqual([]);
	expect(check({ main: { ...root.tracks.main, elements: [] } })).toEqual([]);
});
