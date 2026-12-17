import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { type Canvas, createCanvas } from "@napi-rs/canvas";
import { EditorCore } from "@/core";
import { boxedSize, BOX_FIT, BOX_SHAPE } from "@/media/picture-box";
import type { MediaAsset } from "@/media/types";
import * as fonts from "@/fonts/google-fonts";
import { getElementBounds } from "@/preview/element-bounds";
import { previewEditor } from "@/preview/__tests__/controller-harness";
import { loadImageSource } from "@/services/renderer/nodes/image-node";
import { buildScene, collectVisibleMedia } from "@/services/renderer/scene-builder";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations/version";
import type { ImageElement, TimelineElement, TScene } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import { buildOwnTemplate, picturesAsNamed } from "./build-own";
import { fillByPerson, fillTemplate, readTemplateFields } from "./fields";
import { checkTemplateFile, type TemplateFile } from "./file";
import * as own from "./own";
import { PICTURE_LIMITS, readPicture, saysMore, toPictureData } from "./picture-data";
import { addTemplatePictures } from "./pictures";
import { placeTemplate } from "./place";
import { resetTemplate } from "./reset";
import { clipList } from "./tracks";

const WIDE = { width: 1920, height: 1080 }, TALL = { width: 1080, height: 1920 };

/** A picture of this size in one color, as a file's bytes. */
function drawn(width: number, height: number, type: "image/png" | "image/jpeg" | "image/webp" = "image/png", color = "#C81D34"): Uint8Array {
	const canvas = createCanvas(width, height);
	const context = canvas.getContext("2d");
	context.fillStyle = color;
	context.fillRect(0, 0, width, height);
	return new Uint8Array(canvas.toBuffer(type as "image/png"));
}
const LOGO = { type: "image/png", data: toPictureData(drawn(40, 20)), name: "logo.png", credit: { license: "CC BY 4.0", attributionRequired: true, shareAlike: false, credit: '"Logo" by Ann, CC BY 4.0' } };
const PHOTO = { type: "image/jpeg", data: toPictureData(drawn(30, 30, "image/jpeg")) };

const picture = (id: string, mediaId: string, params: object = {}, more: object = {}) => ({
	id, type: "image", name: id, mediaId, startTime: 0, duration: t(4), trimStart: 0, trimEnd: 0, params: { [BOX_SHAPE]: 2, "transform.scaleX": 0.2, "transform.scaleY": 0.2, ...params }, ...more,
});
const layer = (element: { id: string; type: string }) => ({ id: `layer-${element.id}`, name: "", type: element.type === "text" ? "text" : "video", hidden: false, muted: false, elements: [element] });
const title = { id: "title", type: "text", name: "title", startTime: 0, duration: t(4), trimStart: 0, trimEnd: 0, params: { content: "Episode 12" } };
/** A title with a logo in the corner. */
const raw = (more: object = {}, clips: { id: string; type: string }[] = [picture("logo", "a"), title]) => ({
	format: "bopcut-template", v: 1, project: CURRENT_PROJECT_VERSION, id: "opener", name: "Opener", group: "titles", frame: WIDE, duration: 4, in: 0.5, out: 0.5,
	fields: [{ id: "logo", name: "Logo", set: [{ element: "logo", param: "mediaId" }] }, { id: "title", name: "Title", set: [{ element: "title", param: "content" }] }], fonts: [],
	tracks: { overlay: clips.map(layer), main: { id: "main", name: "Main", type: "video", hidden: false, muted: false, elements: [] }, audio: [] },
	pictures: { a: LOGO }, ...more,
});
const said = (work: () => unknown) => {
	try { work(); return "accepted"; } catch (error) { return (error as Error).message; }
};
const imageOf = (scene: TScene, name = "logo") => clipList(scene.tracks).find((clip) => clip.name === name) as ImageElement;
const asset = (id: string, width: number, height: number): MediaAsset => ({ id, name: `${id}.png`, type: "image", file: new File([], `${id}.png`), url: `blob:${id}`, width, height });

describe("a picture's bytes", () => {
	test("say what it is and how large", () => {
		for (const type of ["image/png", "image/jpeg", "image/webp"] as const) expect(readPicture(drawn(300, 70, type))).toEqual({ type, width: 300, height: 70 });
		// The header of a WebP with transparency beside it, and of a lossless one.
		const webp = (kind: string, ...bytes: number[]) => {
			const file = new Uint8Array(40);
			file.set(new TextEncoder().encode(`RIFF    WEBP${kind}`));
			file.set(bytes, 20);
			return readPicture(file);
		};
		expect(webp("VP8X", 0x10, 0, 0, 0, 0x2b, 1, 0, 69, 0, 0)).toEqual({ type: "image/webp", width: 300, height: 70 });
		const bits = (299 | (69 << 14)) >>> 0;
		expect(webp("VP8L", 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, bits >>> 24)).toEqual({ type: "image/webp", width: 300, height: 70 });
		for (const bytes of [[], [0xff, 0xd8], [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda], new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"), new TextEncoder().encode("GIF89a                    ")]) expect(readPicture(new Uint8Array(bytes))).toBeNull();
	});

	test("tell whether they hold more than the picture, such as where it was taken", () => {
		expect([drawn(4, 4), drawn(4, 4, "image/jpeg")].map(saysMore)).toEqual([false, false]);
		expect(saysMore(new Uint8Array([...drawn(4, 4, "image/jpeg"), ...new TextEncoder().encode("Exif\0\0MM")]))).toBe(true);
	});
});

describe("a template file with pictures", () => {
	test("keeps the ones its clips show, their credit with them, and reads the same again", () => {
		const file = checkTemplateFile(raw({ pictures: { a: LOGO, unused: PHOTO } }));
		expect(file.pictures).toEqual({ a: LOGO } as never);
		expect(checkTemplateFile(JSON.parse(JSON.stringify(file)))).toEqual(file);
		expect(readTemplateFields({ template: { name: "", frame: WIDE, in: t(0), out: t(0), fields: file.fields }, tracks: file.tracks }).map(({ field, kind, value }) => [field.id, kind, value])).toEqual([["logo", "picture", "a"], ["title", "text", "Episode 12"]]);
		// Cut off by a slash and a control character, a name is only a name.
		expect(checkTemplateFile(raw({ pictures: { a: { ...LOGO, name: "../up\u0000.png" } } })).pictures!.a.name).toBe(".. up.png");
		expect("pictures" in checkTemplateFile(raw({ pictures: undefined }, [picture("logo", ""), title]))).toBe(false);
	});

	test("refuses a picture under another kind's name, a too large one, and a clip of one that is not there", () => {
		const given = (pictures: object, clip: object = picture("logo", "a")) => said(() => checkTemplateFile(raw({ pictures }, [clip as never, title])));
		expect(given({ a: LOGO })).toBe("accepted");
		expect(given({ a: { ...LOGO, type: "image/jpeg" } })).toContain("not the kind it says");
		expect(given({ a: { ...LOGO, data: toPictureData(new TextEncoder().encode("<svg onload='alert(1)' xmlns='http://www.w3.org/2000/svg'></svg>")) } })).toContain("is not a PNG, JPEG or WebP picture");
		expect(given({ a: { ...LOGO, data: "https://example.com/a.png" } })).toContain("is not a picture");
		expect(given({ a: { ...LOGO, url: "x" } })).toContain("url");
		expect(given({ a: { ...LOGO, data: "A".repeat(Math.ceil(PICTURE_LIMITS.bytes / 3) * 4 + 4) } })).toContain("larger than 2 MB");
		expect(given({ a: { ...LOGO, data: toPictureData(drawn(5000, 2)) } })).toContain("larger than 4096 pixels");
		expect(given({ "a/b": LOGO })).toContain("cannot be named");
		expect(given(JSON.parse(`{"__proto__":${JSON.stringify(LOGO)}}`), picture("logo", "__proto__"))).toContain("cannot be named");
		expect(given(Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`p${index}`, LOGO])))).toContain("at most 8 pictures");
		expect(given({})).toContain("shows a picture that is not in the file");
		expect(given({ a: LOGO }, picture("logo", "a", { [BOX_SHAPE]: 0 }))).toContain("box.shape");
		expect(given({ a: LOGO }, picture("logo", "a", { "model.animation": 1 }))).toContain("model.animation");
	});
});

describe("a picture in its box", () => {
	test("a tall and a wide one take the same room, whole inside it or covering it", () => {
		const box = { shape: 2, fit: "contain" as const };
		expect([boxedSize({ width: 100, height: 400 }, box), boxedSize({ width: 1000, height: 100 }, box)]).toEqual([{ width: 800, height: 400 }, { width: 1000, height: 500 }]);
		expect([boxedSize({ width: 100, height: 400 }, { ...box, fit: "cover" }), boxedSize({ width: 1000, height: 100 }, { ...box, fit: "cover" })]).toEqual([{ width: 100, height: 50 }, { width: 200, height: 100 }]);
		const boundsWith = (media: MediaAsset, params: object) => getElementBounds({
			element: { ...picture("logo", media.id, params) } as unknown as TimelineElement, canvasSize: WIDE, mediaAsset: media, localTime: 0,
		})!;
		for (const fit of ["contain", "cover"]) {
			const [tall, wide] = [asset("tall", 100, 400), asset("wide", 1000, 100)].map((media) => boundsWith(media, { [BOX_FIT]: fit }));
			expect([wide.width, wide.height]).toEqual([tall.width, tall.height]);
			expect([tall.width, tall.height].map(Math.round)).toEqual([384, 192]);
		}
		// Without a box it has its own shape, as before there were any.
		const free = boundsWith(asset("tall", 100, 400), { [BOX_SHAPE]: 0 });
		expect([free.width, free.height].map(Math.round)).toEqual([54, 216]);
	});

	const globals = { OffscreenCanvas: Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas"), Image: Object.getOwnPropertyDescriptor(globalThis, "Image") };
	beforeAll(() => {
		// A picture is as large as its URL says, all of it red.
		class Picture {
			onload: (() => void) | null = null;
			naturalWidth = 0;
			naturalHeight = 0;
			set src(url: string) {
				[this.naturalWidth, this.naturalHeight] = url.match(/\d+x\d+/)![0].split("x").map(Number);
				queueMicrotask(() => this.onload?.());
			}
		}
		function Surface(wide: number, high: number) {
			const canvas = createCanvas(wide, high);
			const context = canvas.getContext("2d");
			context.drawImage = ((_: unknown, x: number, y: number, width: number, height: number) => { context.fillStyle = "#ff0000"; context.fillRect(x, y, width, height); }) as never;
			canvas.getContext = (() => context) as never;
			return canvas;
		}
		Object.defineProperty(globalThis, "Image", { configurable: true, writable: true, value: Picture });
		Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Surface });
	});
	afterAll(() => {
		for (const [name, descriptor] of Object.entries(globals)) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else Reflect.deleteProperty(globalThis, name);
		}
	});

	test("is drawn in the middle of it, with nothing around it", async () => {
		const at = async (url: string, fit: "contain" | "cover") => {
			const { source, width, height, naturalWidth, naturalHeight } = await loadImageSource({ url, box: { shape: 1, fit } });
			const context = (source as unknown as Canvas).getContext("2d");
			const red = (x: number, y: number) => context.getImageData(x, y, 1, 1).data[3] > 0;
			return { size: [width, height], natural: [naturalWidth, naturalHeight], corner: red(1, 1), middle: red(width / 2, height / 2) };
		};
		expect(await at("blob:wide-200x100", "contain")).toEqual({ size: [200, 200], natural: [200, 200], corner: false, middle: true });
		expect(await at("blob:tall-100x200", "contain")).toEqual({ size: [200, 200], natural: [200, 200], corner: false, middle: true });
		expect(await at("blob:wide-200x100", "cover")).toEqual({ size: [100, 100], natural: [100, 100], corner: true, middle: true });
		// A very flat one in a very tall box is drawn no larger than it helps.
		const { width, height } = await loadImageSource({ url: "blob:flat-4000x10", box: { shape: 0.05, fit: "contain" } });
		expect([width <= 4096, height]).toEqual([true, 4096]);
	});
});

describe("a template with pictures on the timeline", () => {
	const file = checkTemplateFile(raw());
	const built = (media = { a: "m1" }, values = {}) => buildOwnTemplate({ file, hash: "h", media, frame: WIDE, values }).scene;

	test("shows the project's media, and is not built without them", () => {
		expect(imageOf(built()).mediaId).toBe("m1");
		expect(said(() => buildOwnTemplate({ file, hash: "h", frame: WIDE }))).toContain("the picture a of this template is not in the project");
		expect(imageOf(buildOwnTemplate({ file, hash: "h", media: picturesAsNamed(file), frame: WIDE }).scene).mediaId).toBe("a");
	});

	test("an empty field hides the clip and its file is asked for nowhere; a picture brings it back", () => {
		const empty = fillTemplate(built(), { logo: "" });
		expect(imageOf(empty)).toMatchObject({ mediaId: "", hidden: true });
		// Shown by another hand, it still draws nothing and keeps no export waiting for a file.
		const shown = { ...empty, tracks: { ...empty.tracks, overlay: empty.tracks.overlay.map((track) => ({ ...track, elements: track.elements.map((clip) => ({ ...clip, hidden: false })) })) } } as TScene;
		expect(collectVisibleMedia({ tracks: shown.tracks, scenes: [shown], duration: t(4) })).toEqual([]);
		expect(buildScene({ tracks: shown.tracks, mediaAssets: [], duration: t(4), canvasSize: WIDE, background: { type: "color", color: "#000000" }, scenes: [shown] }).children.flatMap(({ constructor }) => (constructor.name === "ImageNode" ? ["image"] : []))).toEqual([]);
		expect(getElementBounds({ element: imageOf(shown), canvasSize: WIDE, mediaAsset: null, localTime: 0 })).toBeNull();
		const back = fillByPerson(empty, { logo: "m2" });
		expect(imageOf(back)).toMatchObject({ mediaId: "m2", hidden: false });
		// A part that was switched off stays off when its picture is another.
		const off = { ...built(), tracks: { ...built().tracks, overlay: [layer(picture("logo", "m1", {}, { hidden: true }))] } } as unknown as TScene;
		expect(imageOf(fillTemplate({ ...off, template: { ...built().template!, fields: file.fields.slice(0, 1) } }, { logo: "m2" }))).toMatchObject({ mediaId: "m2", hidden: true });
	});

	test("in another frame the box is as large a part of it and keeps its place, whatever the picture", () => {
		const corner = checkTemplateFile(raw({}, [picture("logo", "a", { "transform.positionX": 720, "transform.positionY": -420 }), title]));
		const boundsIn = (frame: typeof WIDE, media: MediaAsset) => {
			const { scene } = buildOwnTemplate({ file: corner, hash: "h", media: { a: media.id }, frame });
			return getElementBounds({ element: imageOf(scene), canvasSize: frame, mediaAsset: media, localTime: 0 })!;
		};
		for (const media of [asset("tall", 100, 400), asset("wide", 1000, 100)]) {
			const [wide, tall] = [boundsIn(WIDE, media), boundsIn(TALL, media)];
			expect([tall.width / tall.height, wide.width / wide.height].map((shape) => Math.round(shape * 100) / 100)).toEqual([2, 2]);
			expect(Math.round(tall.width)).toBe(Math.round(wide.width));
			const right = (bounds: typeof wide, frame: typeof WIDE) => Math.round(frame.width - bounds.cx - bounds.width / 2);
			const top = (bounds: typeof wide) => Math.round(bounds.cy - bounds.height / 2);
			expect([right(tall, TALL), top(tall)]).toEqual([right(wide, WIDE), top(wide)]);
		}
	});
});

describe("placing one", () => {
	let imported: File[];
	const file: TemplateFile = checkTemplateFile(raw());
	/** An open project whose imports are kept in memory, with `assets` in Media. */
	function open(assets: MediaAsset[] = []) {
		const { editor } = previewEditor();
		editor.media.setAssets({ assets });
		imported = [];
		const session = { projectId: editor.project.getActive().metadata.id, signal: new AbortController().signal };
		spyOn(editor.media, "startImport").mockReturnValue(session);
		spyOn(editor.project, "canImportMedia").mockReturnValue(true);
		spyOn(editor.media, "importFile").mockImplementation(async ({ file: given, credit, namesProject }) => {
			expect(namesProject).toBe(false);
			const added = { id: `new-${imported.length}`, name: given.name, type: "image", file: given, width: 40, height: 20, credit } as MediaAsset;
			imported.push(given);
			editor.media.setAssets({ assets: [...editor.media.getAssets(), added] });
			return added;
		});
		spyOn(editor.media, "persistBinChange").mockResolvedValue(undefined);
		return editor;
	}
	const content = (editor: EditorCore) => editor.scenes.getScenes().find(({ template }) => template)!;
	let spies: { mockRestore: () => void }[];
	beforeEach(() => {
		EditorCore.reset();
		spies = [spyOn(own, "ownTemplate").mockImplementation(async () => ({ file, hash: "h" })), spyOn(fonts, "loadFonts").mockResolvedValue(undefined)];
	});
	afterEach(() => {
		for (const spy of spies) spy.mockRestore();
		EditorCore.reset();
	});

	test("puts its pictures in Media once, credit included, and Undo takes template and pictures back in one step", async () => {
		const editor = open();
		expect(await placeTemplate({ editor, id: "opener", locale: "en", startTime: t(0) })).toBe(true);
		expect(editor.media.getAssets()).toMatchObject([{ name: "logo.png", credit: LOGO.credit }]);
		expect(imageOf(content(editor)).mediaId).toBe("new-0");
		expect(await placeTemplate({ editor, id: "opener", locale: "en", startTime: t(6) })).toBe(true);
		expect([imported.length, editor.scenes.getScenes().filter(({ template }) => template).map((scene) => imageOf(scene).mediaId)]).toEqual([1, ["new-0", "new-0"]]);
		editor.command.undo();
		expect(editor.media.getAssets().length).toBe(1);
		editor.command.undo();
		expect([editor.media.getAssets(), content(editor), editor.command.canUndo()]).toEqual([[], undefined, false] as never);
		editor.command.redo();
		expect([editor.media.getAssets().map(({ id }) => id), imageOf(content(editor)).mediaId]).toEqual([["new-0"], "new-0"]);
	});

	test("uses a picture the project has already, told by its bytes and not its name", async () => {
		const bytes = drawn(40, 20);
		const other = bytes.slice();
		other[other.length - 1] ^= 1;
		const stored = (id: string, data: Uint8Array, more: object = {}) => ({ ...asset(id, 40, 20), file: new File([data as Uint8Array<ArrayBuffer>], "IMG_1.png"), credit: LOGO.credit, ...more });
		const editor = open([stored("another", other), stored("mine", bytes)]);
		await placeTemplate({ editor, id: "opener", locale: "en", startTime: t(0) });
		expect([imported.length, imageOf(content(editor)).mediaId]).toEqual([0, "mine"]);
		editor.command.undo();
		expect(editor.media.getAssets().length).toBe(2);
		// One that does not say whom to credit would leave the credit out of the export.
		const uncredited = open([stored("mine", bytes, { credit: undefined })]);
		await placeTemplate({ editor: uncredited, id: "opener", locale: "en", startTime: t(0) });
		expect([imported.length, imageOf(content(uncredited)).mediaId]).toEqual([1, "new-0"]);
	});

	test("when one cannot be added nothing is placed and the others do not stay", async () => {
		const two = checkTemplateFile(raw({ pictures: { a: LOGO, b: PHOTO } }, [picture("logo", "a"), picture("photo", "b"), title]));
		const editor = open();
		const work = spyOn(editor.media, "importFile");
		const whole = work.getMockImplementation()!;
		work.mockImplementation(async (options) => {
			if (imported.length === 0) return whole(options);
			options.onFailure?.("the disk is full");
			return null;
		});
		await expect(addTemplatePictures({ editor, file: two })).rejects.toThrow("The picture b of Opener was not added: the disk is full");
		expect([imported.length, editor.media.getAssets()]).toEqual([1, []]);
	});

	test("another scene opened while its pictures were read: it is not placed, and they do not stay", async () => {
		const editor = open();
		const work = spyOn(editor.media, "importFile");
		const whole = work.getMockImplementation()!;
		const here = editor.scenes.getActiveSceneOrNull();
		work.mockImplementation(async (options) => {
			const added = await whole(options);
			spyOn(editor.scenes, "getActiveSceneOrNull").mockReturnValue({ ...here!, id: "elsewhere" });
			return added;
		});
		expect(await placeTemplate({ editor, id: "opener", locale: "en", startTime: t(0) })).toBe(false);
		expect([content(editor), editor.media.getAssets(), editor.command.canUndo()]).toEqual([undefined, [], false] as never);
	});

	test("Reset brings a picture back that is no longer in Media, in the same Undo step", async () => {
		const editor = open();
		await placeTemplate({ editor, id: "opener", locale: "en", startTime: t(0) });
		const { id } = content(editor);
		editor.timeline.changeTemplates({ sceneIds: [id], change: (scene) => fillByPerson(scene, { logo: "" }) });
		expect(editor.media.discardUnusedAsset({ projectId: editor.project.getActive().metadata.id, id: "new-0" })).toBe(true);
		const { scene, added } = (await resetTemplate({ editor, scene: content(editor), locale: "en" }))!;
		editor.timeline.changeTemplates({ sceneIds: [id], change: () => scene }, added);
		expect([imageOf(content(editor)).mediaId, !!imageOf(content(editor)).hidden, editor.media.getAssets().length]).toEqual(["new-1", false, 1]);
		editor.command.undo();
		expect([imageOf(content(editor)).mediaId, editor.media.getAssets().length]).toEqual(["", 0]);
	});

	test("a picture chosen in a field goes in with the file it was just added from", () => {
		const editor = open();
		const { scene, element } = buildOwnTemplate({ file, hash: "h", media: { a: "m1" }, frame: WIDE });
		editor.timeline.addTemplate({ scene, element, startTime: t(0) });
		const undone: string[] = [];
		editor.timeline.previewTemplates({ sceneIds: [scene.id], change: (shown) => fillByPerson(shown, { logo: "m2" }) });
		editor.timeline.commitPreview({ along: [{ execute() {}, undo: () => undone.push("file"), redo() {}, label: null } as never] });
		expect(imageOf(content(editor)).mediaId).toBe("m2");
		editor.command.undo();
		expect([imageOf(content(editor)).mediaId, undone]).toEqual(["m1", ["file"]]);
	});
});
