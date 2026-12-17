import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Canvas } from "@napi-rs/canvas";
import { EditorCore } from "@/core";
import { getShownElements, outward } from "@/preview/compound-bounds";
import { PreviewInteractionController } from "@/preview/controllers/preview-interaction-controller";
import { type ElementBounds, getVisibleElementsWithBounds } from "@/preview/element-bounds";
import { placeInside } from "@/preview/template-text";
import { BUILT_IN_TEMPLATES } from "@/templates/built-in";
import { buildTemplate } from "@/templates/build";
import { readTemplateFields } from "@/templates/fields";
import { resetTextMeasurementContext } from "@/text/measure-element";
import { scene, t } from "@/timeline/__tests__/compound-fixtures";
import type { CompoundElement, TScene } from "@/timeline";
import { graphic, pointer, previewDeps, previewEditor } from "./controller-harness";

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => {
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas });
	resetTextMeasurementContext();
});
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
	resetTextMeasurementContext();
});
beforeEach(() => EditorCore.reset());
afterEach(() => EditorCore.reset());

const CANVAS = { width: 1920, height: 1080 }, CLIP = { trackId: "clip", elementId: "c" };
const MOVED = { "transform.positionX": 200, "transform.positionY": -300, "transform.scaleX": 0.6, "transform.scaleY": 0.8, "transform.rotate": 30 };

/** The ticket name, or another design, on the timeline, with these numbers; `around` puts it in something else first. */
function open({ design = "ticket-name", params = {}, change = (content: TScene) => content, around }: {
	design?: string; params?: Record<string, number>; change?: (content: TScene) => TScene; around?: (clip: CompoundElement) => { clip: CompoundElement; scenes: TScene[] };
} = {}) {
	const { editor, scenes: [host] } = previewEditor();
	const built = buildTemplate({ definition: BUILT_IN_TEMPLATES.find(({ id }) => id === design)!, frame: CANVAS, locale: "en" });
	const own = { ...built.element, id: "c", startTime: t(0), params: { ...built.element.params, ...params } } as CompoundElement;
	const { clip, scenes } = around?.(own) ?? { clip: own, scenes: [] };
	host.tracks = { ...host.tracks, main: { ...host.tracks.main, elements: [] }, audio: [], overlay: [{ id: "clip", name: "Clip", type: "video", hidden: false, muted: false, elements: [clip] }] };
	editor.scenes.setScenes({ scenes: [host, change(built.scene), ...scenes], activeSceneId: "main" });
	editor.selection.clearSelection();
	const opened: unknown[] = [];
	const deps = previewDeps(editor);
	const controller = new PreviewInteractionController({ depsRef: { current: { ...deps, scene: { ...deps.scene, openCompound: (ref) => opened.push(ref) } } } });
	return { editor, controller, opened, content: () => editor.timeline.getPreviewScenes().find(({ id }) => id === built.scene.id)!, id: built.scene.id };
}
type Open = ReturnType<typeof open>;

const frameOf = (tracks: TScene["tracks"], elementId: string): ElementBounds =>
	getVisibleElementsWithBounds({ tracks, currentTime: t(2), canvasSize: CANVAS, mediaAssets: [], includeCompound: true }).find((entry) => entry.elementId === elementId)!.bounds;
/** A clip inside the template, by the name the design gives it, and its box on the template's own canvas. */
function part({ content }: Open, name: string) {
	const { tracks } = content();
	return getShownElements({ tracks, currentTime: t(2), canvasSize: CANVAS, mediaAssets: [], scenes: [] }).find(({ element }) => element.name === name)!;
}
/** The middle of one of its clips, `share` of its width and height away, on the open canvas. */
function spot(h: Open, name: string, shareX = 0, shareY = 0): [number, number] {
	const { cx, cy, width, height } = part(h, name).bounds;
	const { x, y } = outward({ x: cx + width * shareX, y: cy + height * shareY }, frameOf(h.editor.scenes.getActiveScene().tracks, "c"), CANVAS);
	return [x, y];
}
const doubleClick = ({ controller }: Open, [x, y]: [number, number]) => controller.onDoubleClick(pointer()(x, y, "dblclick") as never);
const values = (content: TScene) => Object.fromEntries(readTemplateFields(content).map(({ field, value }) => [field.id, value]));

test.each([["as it is placed", {}], ["moved, stretched and turned", MOVED]])("a double-click on a text of a template types in its field (%s), as one Undo step", (_, params) => {
	const h = open({ params });
	const before = values(h.content());
	doubleClick(h, spot(h, "title"));
	expect(h.controller.editingText).toMatchObject({ ...CLIP, element: { type: "text", name: "title" }, field: { sceneId: h.id, id: "title" } });
	expect(h.opened).toEqual([]);
	h.controller.previewTextEdit("Ay");
	h.controller.previewTextEdit("Ayu Lestari");
	// It shows while it is typed, and is stored when the field closes.
	expect(values(h.content())).toEqual({ ...before, title: "Ayu Lestari" });
	expect(h.editor.command.canUndo()).toBe(false);
	h.controller.commitTextEdit();
	expect(h.controller.editingText).toBeNull();
	expect(values(h.editor.scenes.getScenes()[1])).toEqual({ ...before, title: "Ayu Lestari" });
	h.editor.command.undo();
	expect([values(h.editor.scenes.getScenes()[1]), h.editor.command.canUndo()]).toEqual([before, false]);
	h.controller.destroy();
});

test("Escape leaves the words as they were", () => {
	const h = open();
	const before = h.editor.scenes.getScenes()[1];
	doubleClick(h, spot(h, "label"));
	h.controller.previewTextEdit("Something");
	h.controller.cancelTextEdit();
	expect([h.controller.editingText, h.content() === before, h.editor.command.canUndo(), h.editor.timeline.isPreviewActive()]).toEqual([null, true, false, false]);
	h.controller.destroy();
});

test("a press just beside the letters means them; one that is not on a field's text opens the clip", () => {
	// Large letters on a color that fills the frame.
	const h = open({ design: "slab-title" });
	const { width, height } = part(h, "title").bounds;
	doubleClick(h, spot(h, "title", 0.5 + (0.3 * height) / width));
	expect(h.controller.editingText?.field?.id).toBe("title");
	h.controller.cancelTextEdit();
	// The corner of the color, with the letters a tenth as large: far from them in any font.
	const small = open({ design: "slab-title", change: (content) => ({ ...content, tracks: { ...content.tracks, overlay: content.tracks.overlay.map((track) => ({ ...track, elements: track.elements.map((element) =>
		element.type === "text" ? { ...element, params: { ...element.params, "transform.scaleX": 0.1, "transform.scaleY": 0.1 }, animations: undefined } : element) })) as typeof content.tracks.overlay } }) });
	doubleClick(small, [1900, 20]);
	expect([small.controller.editingText, small.opened]).toEqual([null, [CLIP]]);
	// The same text once the template does not offer it.
	const fixed = open({ change: (content) => ({ ...content, template: { ...content.template!, fields: content.template!.fields.filter(({ id }) => id !== "title") } }) });
	doubleClick(fixed, spot(fixed, "title"));
	expect([fixed.controller.editingText, fixed.opened]).toEqual([null, [CLIP]]);
	// And a clip that is no template at all.
	const plain = open({ change: ({ template: _, ...content }) => content });
	doubleClick(plain, spot(plain, "title"));
	expect([plain.controller.editingText, plain.opened]).toEqual([null, [CLIP]]);
	for (const { controller } of [h, small, fixed, plain]) controller.destroy();
});

test("a text under something else of the design is not meant, and one that is typed in while it plays stops it", () => {
	const h = open();
	const at = spot(h, "title");
	const [main, inner] = h.editor.scenes.getScenes();
	const { cx, cy } = part(h, "title").bounds;
	const picture = graphic("cover", { "transform.positionX": cx - 960, "transform.positionY": cy - 540, "transform.scaleX": 0.1, "transform.scaleY": 0.1 });
	const cover = { id: "cover", name: "Cover", type: "graphic" as const, hidden: false, elements: [{ ...picture, duration: t(5) }] };
	h.editor.scenes.setScenes({ scenes: [main, { ...inner, tracks: { ...inner.tracks, overlay: [cover, ...inner.tracks.overlay] } }], activeSceneId: "main" });
	doubleClick(h, at);
	expect([h.controller.editingText, h.opened]).toEqual([null, [CLIP]]);
	h.controller.destroy();

	const playing = open();
	const calls: string[] = [];
	const deps = previewDeps(playing.editor);
	const controller = new PreviewInteractionController({ depsRef: { current: { ...deps, playback: { getIsPlaying: () => calls.length === 0, pause: () => calls.push("pause"), subscribe: () => () => {} } } } });
	controller.onDoubleClick(pointer()(...spot(playing, "title"), "dblclick") as never);
	expect([calls, controller.editingText?.field?.id]).toEqual([["pause"], "title"]);
	controller.destroy();
	playing.controller.destroy();
});

test("a locked template is opened, not typed in", () => {
	const h = open();
	const at = spot(h, "title");
	h.editor.timeline.setElementsLocked({ elements: [CLIP], locked: true });
	doubleClick(h, at);
	expect([h.controller.editingText, h.opened]).toEqual([null, [CLIP]]);
	h.controller.destroy();
});

test("a template inside a compound clip is typed in through both, and its field is where the letters are", () => {
	let inner!: CompoundElement;
	const h = open({
		params: MOVED,
		around: (clip) => {
			inner = { ...clip, id: "inner" };
			const main = { id: "m", name: "Main", type: "video" as const, muted: false, hidden: false, elements: [] };
			return {
				clip: { ...clip, sceneId: "group", params: { ...clip.params, "transform.positionX": -100, "transform.positionY": 50, "transform.scaleX": 0.5, "transform.scaleY": 0.5, "transform.rotate": -20 } },
				scenes: [scene("group", { main, audio: [], overlay: [{ id: "g", name: "G", type: "video", hidden: false, muted: false, elements: [inner] }] })],
			};
		},
	});
	const group = h.editor.scenes.getScenes().find(({ id }) => id === "group")!;
	const { cx, cy } = part(h, "title").bounds;
	const near = frameOf(group.tracks, "inner"), far = frameOf(h.editor.scenes.getActiveScene().tracks, "c");
	const { x, y } = outward(outward({ x: cx, y: cy }, near, CANVAS), far, CANVAS);
	doubleClick(h, [x, y]);
	const editing = h.controller.editingText!;
	expect([editing.trackId, editing.elementId, editing.field?.id, editing.field?.inside.frames]).toEqual(["clip", "c", "title", [near, far]]);
	const place = placeInside(editing.field!.inside.frames, CANVAS, { x: cx - 960, y: cy - 540 }, { scaleX: 1, scaleY: 1, rotate: 0 });
	expect([place.middle.x, place.middle.y]).toEqual([expect.closeTo(x, 6), expect.closeTo(y, 6)]);
	// 30° and -20°, and 0.6 of a half: the way to its right on the open canvas.
	const radians = (10 * Math.PI) / 180;
	expect([place.right.x, place.right.y]).toEqual([expect.closeTo(0.3 * Math.cos(radians), 6), expect.closeTo(0.3 * Math.sin(radians), 6)]);
	expect([place.down.x, place.down.y]).toEqual([expect.closeTo(-0.4 * Math.sin(radians), 6), expect.closeTo(0.4 * Math.cos(radians), 6)]);
	h.controller.destroy();
});

test("the place of a text that is turned and stretched itself", () => {
	const frame: ElementBounds = { cx: 960, cy: 540, width: 1920, height: 1080, rotation: 0 };
	const place = placeInside([frame], CANVAS, { x: 10, y: 20 }, { scaleX: 2, scaleY: 3, rotate: 90 });
	const rounded = ({ x, y }: { x: number; y: number }) => [Math.round(x * 1e6) / 1e6 + 0, Math.round(y * 1e6) / 1e6 + 0];
	expect([rounded(place.middle), rounded(place.right), rounded(place.down)]).toEqual([[970, 560], [0, 3], [-2, 0]]);
});
