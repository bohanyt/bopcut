import { afterEach, expect, test } from "bun:test";
import type { SceneTracks, TextElement, TimelineElement, TScene } from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import { buildTextElement } from "@/timeline/element-utils";
import { type MediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";
import { MAX_RENDER_PRESETS, newRenderPresets, renderedTextStyles, saveRenderPresets, styleKey } from "./render-presets";
import { STARTER_PRESETS } from "./starter-presets";

let ids = 0;
const text = (params: Record<string, string | number | boolean>, extra: Partial<TextElement> = {}): TimelineElement =>
	({
		...buildTextElement({ raw: { ...DEFAULTS.text.element, params: { ...DEFAULTS.text.element.params, ...params } }, startTime: ZERO_MEDIA_TIME }),
		id: `text-${++ids}`,
		...extra,
	}) as TimelineElement;
const scene = (id: string, overlay: TimelineElement[][], main: TimelineElement[] = []): TScene =>
	({
		id, name: id, isMain: id === "root", bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: {
			main: { id: `${id}-main`, name: "Main", type: "video", muted: false, hidden: false, elements: main },
			overlay: overlay.map((elements, i) => ({ id: `${id}-t${i}`, name: `Text ${i}`, type: "text", hidden: false, elements })),
			audio: [],
		} as unknown as SceneTracks,
	}) as TScene;

const YELLOW = { color: "#ffd400", fontWeight: "bold", "stroke.outer.width": 0.2 };
const BOX = { "background.enabled": true, "background.color": "#000000" };
const RED = { color: "#ff0000" };

test("a render's text styles, the most used first, without hidden, empty, transition or plain text", () => {
	const nested = scene("nested", [[text({ ...RED, content: "Inside a compound clip" })]]);
	const root = scene("root", [
		[text({ ...BOX, content: "Title" }), text({ ...YELLOW, content: "one" }), text({ ...YELLOW, content: "two" })],
		[
			text({ ...YELLOW, content: "three" }),
			text({ ...RED, content: "Hidden" }, { hidden: true } as Partial<TextElement>),
			text({ ...RED, content: "   " }),
			text({ ...RED, content: "Copy" }, { transitionOf: "text-1" } as Partial<TextElement>),
			// Nothing chosen but the size a new text gets on a vertical frame.
			text({ content: "Plain", fontSize: 8.3 }),
		],
	], [
		{ id: "compound-1", type: "compound", name: "Group", sceneId: "nested", startTime: 0 as MediaTime, duration: TICKS_PER_SECOND as MediaTime, trimStart: 0 as MediaTime, trimEnd: 0 as MediaTime, params: {} } as unknown as TimelineElement,
	]);
	const styles = renderedTextStyles({ scenes: [root, nested], sceneId: "root" });
	expect(styles).toHaveLength(3);
	expect(styles[0]).toMatchObject(YELLOW);
	expect(styles.map((style) => style.color)).toEqual(["#ffd400", "#ffffff", "#ff0000"]);
	expect(styles[1]).toMatchObject(BOX);
	// A hidden track's text is not in the video either.
	const hiddenTrack = scene("root", [[text({ ...RED, content: "x" })]]);
	(hiddenTrack.tracks.overlay[0] as { hidden: boolean }).hidden = true;
	expect(renderedTextStyles({ scenes: [hiddenTrack], sceneId: "root" })).toEqual([]);
});

test("only styles no preset has are saved, under names not taken", () => {
	const [yellow, box, red] = renderedTextStyles({
		scenes: [scene("root", [[text({ ...YELLOW, content: "a" }), text({ ...YELLOW, content: "b" }), text({ ...BOX, content: "c" }), text({ ...RED, content: "d" })]])],
		sceneId: "root",
	});
	const presets = newRenderPresets({
		styles: [yellow, box, red],
		existing: [
			{ name: "Mine", style: box },
			{ name: "From render: Vlog-1", style: { color: "#123456" } },
		],
		base: "From render: Vlog/1",
	});
	expect(presets.map(({ name }) => name)).toEqual(["From render: Vlog-1 (2)", "From render: Vlog-1 (3)"]);
	expect(presets.map(({ style }) => styleKey(style))).toEqual([styleKey(yellow), styleKey(red)]);
	// A render whose styles are all presets saves none.
	expect(newRenderPresets({ styles: [box], existing: [{ name: "Mine", style: box }], base: "x" })).toEqual([]);
	// At most a few from one render.
	const many = Array.from({ length: 12 }, (_, i) => ({ ...yellow, letterSpacing: i + 1 }));
	expect(newRenderPresets({ styles: many, existing: [], base: "x" })).toHaveLength(MAX_RENDER_PRESETS);
});

test("a starter style used as it is, in the size and line width its frame gave it, is not saved again", () => {
	const used = STARTER_PRESETS.map((preset) => text({ ...preset.style, content: preset.name, fontSize: 9.7 }));
	const caption = text({ ...STARTER_PRESETS[0].style, content: "a caption", fontSize: 5, "caption.maxWidth": 810, "caption.noOrphan": true });
	const styles = renderedTextStyles({ scenes: [scene("root", [[...used, caption]])], sceneId: "root" });
	expect(styles).toHaveLength(STARTER_PRESETS.length + 1);
	expect(newRenderPresets({ styles, existing: STARTER_PRESETS, base: "x" })).toEqual([]);
	// One thing changed by hand makes it a style of its own; so does the size of a preset that sets one.
	const [changed] = renderedTextStyles({ scenes: [scene("root", [[text({ ...STARTER_PRESETS[0].style, content: "a", color: "#00ff88" })]])], sceneId: "root" });
	expect(newRenderPresets({ styles: [changed], existing: STARTER_PRESETS, base: "x" })).toHaveLength(1);
	expect(newRenderPresets({ styles: [{ ...changed, fontSize: 4 }], existing: [{ name: "Mine", style: changed }], base: "x" })).toHaveLength(1);
});

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

test("saving reads the presets once and writes each new one", async () => {
	const root = scene("root", [[text({ ...YELLOW, content: "a" }), text({ ...RED, content: "b" })]]);
	const [yellow] = renderedTextStyles({ scenes: [root], sceneId: "root" });
	const calls: Array<{ method: string; body?: unknown }> = [];
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		calls.push({ method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
		return new Response(init?.method === "POST" ? "{}" : JSON.stringify([{ name: "Saved", style: yellow }]), { status: 200 });
	}) as typeof fetch;
	expect(await saveRenderPresets({ scenes: [root], sceneId: "root", base: "Dari render: Vlog" })).toBe(1);
	expect(calls.map(({ method }) => method)).toEqual(["GET", "POST"]);
	expect(calls[1].body).toMatchObject({ name: "Dari render: Vlog", style: RED });
	// Nothing to save: nothing is read either.
	calls.length = 0;
	expect(await saveRenderPresets({ scenes: [scene("root", [[text({ content: "Plain" })]])], sceneId: "root", base: "x" })).toBe(0);
	expect(calls).toEqual([]);
});
