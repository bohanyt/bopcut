import { afterEach, expect, test } from "bun:test";
import { EditorCore } from "@/core";
import { getChannelKeys } from "./test-keys";
import { scenesFromStored, scenesToStored } from "@/sync/stored-scenes";
import { calculateTotalDuration } from "@/timeline";
import type { CompoundElement, TextElement, TimelineElement, TScene } from "@/timeline";
import { deepCopyCompoundElements } from "@/timeline/compound";
import { buildResizeMembers } from "@/timeline/controllers/resize-controller";
import { computeGroupResize } from "@/timeline/group-resize";
import { previewEditor } from "@/preview/__tests__/controller-harness";
import { t } from "@/timeline/__tests__/compound-fixtures";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { fillByPerson, fillTemplate, inkOn, readTemplateFields } from "./fields";
import { stretchTemplate, templateEdges } from "./stretch";

afterEach(() => EditorCore.reset());

const WIDE = { width: 1920, height: 1080 }, TALL = { width: 1080, height: 1920 };
const margin = BUILT_IN_TEMPLATES.find(({ id }) => id === "margin-name")!;
const clips = ({ tracks }: Pick<TScene, "tracks">): TimelineElement[] => [...tracks.overlay, tracks.main, ...tracks.audio].flatMap(({ elements }) => elements as TimelineElement[]);
const part = (scene: TScene, name: string) => clips(scene).find((element) => element.name === name)!;
const seconds = (value: number) => value * TICKS_PER_SECOND;
const values = (scene: TScene) => Object.fromEntries(readTemplateFields(scene).map(({ field, value }) => [field.id, value]));

for (const definition of BUILT_IN_TEMPLATES) {
	test(`${definition.id} is made for a wide and a tall frame, and each field changes something`, () => {
		for (const frame of [WIDE, TALL]) {
			const { scene, element } = buildTemplate({ definition, frame, locale: "en" });
			expect(calculateTotalDuration({ tracks: scene.tracks })).toBe(element.duration);
			const before = values(scene);
			expect(Object.keys(before)).toEqual(definition.fields.map(({ id }) => id));
			expect(definition.in + definition.out).toBeLessThan(definition.duration);
			for (const { field, kind, value, animated } of readTemplateFields(scene)) {
				expect([field.id, value !== null, animated]).toEqual([field.id, true, false]);
				const other = kind === "text" ? "Something else" : kind === "switch" ? !value : "#00AA55";
				expect(values(fillTemplate(scene, { [field.id]: other }))).toEqual({ ...before, [field.id]: other });
			}
			// No clip inside belongs to an agent before one places it, and every target is a clip of this copy.
			expect(clips(scene).some((clip) => "agentId" in clip)).toBe(false);
		}
		expect(values(buildTemplate({ definition, frame: WIDE, locale: "id" }).scene)).toEqual({
			...values(buildTemplate({ definition, frame: WIDE, locale: "en" }).scene),
			...Object.fromEntries(definition.fields.flatMap(({ id, text }) => (text ? [[id, text.id]] : []))),
		});
	});
}

test("a longer or shorter template keeps its start and end, and comes back as it was", () => {
	const { scene } = buildTemplate({ definition: margin, frame: WIDE, locale: "en" });
	const times = (content: TScene, name: string) => getChannelKeys(part(content, name)).map((time) => Math.round((time / TICKS_PER_SECOND) * 1000) / 1000);
	// The subtitle rises 0.3 to 0.7 and leaves from 0.4 to 0.15 before the end.
	expect(times(scene, "subtitle")).toEqual([0, 0.3, 0.7, 4.6, 4.85]);
	const longer = stretchTemplate(scene, t(12));
	expect(times(longer, "subtitle")).toEqual([0, 0.3, 0.7, 11.6, 11.85]);
	expect(clips(longer).every(({ startTime, duration }) => startTime === 0 && duration === t(12))).toBe(true);
	// 1 second: a tenth stays for the middle, the start and the end share the rest.
	const edges = templateEdges({ in: seconds(0.7), out: seconds(0.4) }, seconds(1));
	expect([edges.in / seconds(1), edges.out / seconds(1)].map((share) => Math.round(share * 1000) / 1000)).toEqual([0.573, 0.327]);
	const shorter = stretchTemplate(scene, t(1));
	expect(times(shorter, "subtitle")[2]).toBeCloseTo(0.573, 2);
	expect(shorter.template).toBe(scene.template);
	for (const [via, changed] of [["longer", longer], ["shorter", shorter]] as const) {
		const back = stretchTemplate(changed, t(5));
		const [was, now] = [getChannelKeys(part(scene, "subtitle")), getChannelKeys(part(back, "subtitle"))];
		// Within a hundredth of a frame: times are whole ticks, and a middle of a tenth of a second has few of them.
		expect([via, now.length, Math.max(...now.map((time, index) => Math.abs(time - was[index]))) < TICKS_PER_SECOND / 3000]).toEqual([via, was.length, true]);
	}
});

test("a field shows what its properties have: mixed, gone, animated or set in black or white", () => {
	const { scene } = buildTemplate({ definition: margin, frame: WIDE, locale: "en" });
	const dark = fillTemplate(scene, { paper: "#101828", title: "Rani" });
	expect(part(dark, "title").params).toMatchObject({ content: "Rani", "background.color": "#101828", color: "#FFFFFF" });
	expect([inkOn("#FFC914"), inkOn("#2340FF"), inkOn("#FF9EC4"), inkOn("#C81D34")]).toEqual(["#111111", "#FFFFFF", "#111111", "#FFFFFF"]);
	expect(() => fillTemplate(scene, { name: "Rani" })).toThrow('no field "name" (it has title, subtitle, accent, paper)');
	expect(() => fillTemplate(scene, { accent: "reddish" })).toThrow('field "accent" cannot be "reddish"');
	expect(fillTemplate(scene, { accent: "#c81d34" })).toBe(scene);

	const change = (id: string, next: (element: TimelineElement) => TimelineElement[]): TScene => ({
		...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).flatMap((element) => (element.id === id ? next(element) : [element])) }) as typeof track) },
	});
	const title = part(scene, "title"), subtitle = part(scene, "subtitle");
	// A color on two clips that no longer agree.
	const both: TScene = { ...scene, template: { ...scene.template!, fields: [{ id: "color", name: "Color", set: [{ element: title.id, param: "background.color" }, { element: subtitle.id, param: "background.color" }] }] } };
	expect(values(both)).toEqual({ color: null });
	expect(values(fillTemplate(both, { color: "#123456" }))).toEqual({ color: "#123456" });
	// The clip is gone: so are its fields.
	expect(Object.keys(values(change(subtitle.id, () => [])))).toEqual(["title", "paper"]);
	const keyed = change(title.id, (element) => [{ ...element, animations: { ...element.animations, "background.color": { r: { kind: "scalar", keys: [{ id: "k", time: 0 as MediaTime, value: 1, segmentToNext: "linear", tangentMode: "flat" }] } } as never } }]);
	expect(readTemplateFields(keyed).find(({ field }) => field.id === "paper")?.animated).toBe(true);
	expect(() => fillTemplate(keyed, { paper: "#000000" })).toThrow('field "paper" is animated inside the clip');
});

test("what the person fills in is marked as theirs on a clip an agent placed", () => {
	const { scene } = buildTemplate({ definition: margin, frame: WIDE, locale: "en" });
	const owned: TScene = { ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: track.elements.map((element) => ({ ...element, agentId: `guest.${element.name}` })) }) as typeof track) } };
	const filled = fillByPerson(owned, { title: "Rani" });
	expect((part(filled, "title") as { humanFields?: string[] }).humanFields).toEqual(["params.content"]);
	expect((part(filled, "subtitle") as { humanFields?: string[] }).humanFields).toBeUndefined();
});

test("a project keeps its templates, and a copy of one has fields of its own", () => {
	const { scene, element } = buildTemplate({ definition: margin, frame: WIDE, locale: "en" });
	const [stored] = scenesFromStored(JSON.parse(JSON.stringify(scenesToStored([scene]))));
	expect(stored.template).toEqual(scene.template);
	const { elements: [copy], scenes: [copied] } = deepCopyCompoundElements({ elements: [element], sourceScenes: [scene] });
	expect(copy.sceneId).toBe(copied.id);
	expect(values(copied)).toEqual(values(scene));
	expect(values(fillTemplate(copied, { title: "Rani" })).title).toBe("Rani");
	expect((part(scene, "title") as TextElement).params.content).toBe("Sari Wulandari");
});

/** An editor with the name design at 2 s. */
function placed() {
	const { editor } = previewEditor();
	const ref = editor.timeline.addTemplate({ ...buildTemplate({ definition: margin, frame: WIDE, locale: "en" }), startTime: t(2) });
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const clip = () => clips({ tracks: tracks() }).find(({ id }) => id === ref.elementId) as CompoundElement;
	const content = (scenes = editor.scenes.getScenes()) => scenes.find(({ id }) => id === clip().sceneId)!;
	const resize = (side: "left" | "right", by: number) => {
		const members = buildResizeMembers({ tracks: tracks(), selectedElements: [ref], scenes: editor.scenes.getScenes() });
		return computeGroupResize({ members, side, deltaTime: t(by), fps: { numerator: 30, denominator: 1 } }).updates;
	};
	return { editor, ref, tracks, clip, content, resize };
}

test("a template goes on a track above the video, and Undo takes the clip and its content away", () => {
	const { editor, ref, tracks } = placed();
	expect(tracks().main.elements.some(({ id }) => id === ref.elementId)).toBe(false);
	expect(tracks().overlay.find(({ id }) => id === ref.trackId)?.type).toBe("video");
	const count = editor.scenes.getScenes().length;
	editor.command.undo();
	expect([editor.scenes.getScenes().length, clips({ tracks: tracks() }).some(({ id }) => id === ref.elementId)]).toEqual([count - 1, false]);
});

test("a template does not go under a picture that would cover it", () => {
	const { editor } = previewEditor();
	const place = (start: number) => editor.timeline.addTemplate({ ...buildTemplate({ definition: margin, frame: WIDE, locale: "en" }), startTime: t(start) });
	const first = place(0);
	// Over the first one: a layer of its own on top. The layer below is free after it, but this one covers it there.
	const second = place(3);
	expect(second.trackId).not.toBe(first.trackId);
	expect(place(6).trackId).not.toBe(first.trackId);
	expect(place(20).trackId).toBe(editor.scenes.getActiveScene().tracks.overlay.find(({ type }) => type === "video")!.id);
});

test("pulling either edge stretches the content, shown while dragging, in one Undo step", () => {
	const { editor, clip, content, resize } = placed();
	const before = content();
	for (const [side, by, start, length] of [["right", 4, 2, 9], ["left", -1.5, 0.5, 6.5], ["right", -3, 2, 2]] as const) {
		const saved = content(), updates = resize(side, by);
		editor.timeline.previewElementUpdates({ updates });
		expect(calculateTotalDuration({ tracks: content(editor.timeline.getPreviewScenes()).tracks })).toBe(t(length));
		expect(content()).toBe(saved);
		editor.timeline.discardPreview();
		expect(editor.timeline.getPreviewScenes()).toBe(editor.scenes.getScenes());
		editor.timeline.updateElements({ updates });
		expect(clip()).toMatchObject({ startTime: t(start), duration: t(length), trimStart: 0, trimEnd: 0, sourceDuration: t(length) });
		expect(calculateTotalDuration({ tracks: content().tracks })).toBe(t(length));
		const after = content().tracks;
		editor.command.undo();
		expect(clip()).toMatchObject({ startTime: t(2), duration: t(5), sourceDuration: t(5) });
		expect(content().tracks).toEqual(before.tracks);
		editor.command.redo();
		expect(content().tracks).toEqual(after);
		editor.command.undo();
	}
});

test("made very short and longer again, or undone, a template is as it was", () => {
	const { editor, clip, content, resize } = placed();
	const before = content().tracks;
	for (const by of [-4.99, -4.97, -4.8]) {
		editor.timeline.updateElements({ updates: resize("right", by) });
		editor.command.undo();
		expect(content().tracks).toEqual(before);
		// Twice in a row, and back by hand.
		editor.timeline.updateElements({ updates: resize("right", -3) });
		editor.timeline.updateElements({ updates: resize("right", by + 3) });
		editor.command.undo();
		editor.command.undo();
		expect(content().tracks).toEqual(before);
		editor.timeline.updateElements({ updates: resize("right", by) });
		editor.timeline.updateElements({ updates: resize("right", 5 - clip().duration / TICKS_PER_SECOND) });
		expect(content().tracks).toEqual(before);
		editor.command.undo();
		editor.command.undo();
	}
});

test("a template that was cut is trimmed as any clip, and both halves are filled in together", () => {
	const { editor, ref, tracks, clip, content } = placed();
	const before = content().tracks;
	editor.timeline.splitElements({ elements: [ref], splitTime: t(4) });
	const halves = () => clips({ tracks: tracks() }).filter((element): element is CompoundElement => element.type === "compound" && element.sceneId === clip().sceneId);
	expect(halves().map(({ duration }) => duration).sort()).toEqual([t(2), t(3)]);
	expect(content().tracks).toBe(before);
	const members = buildResizeMembers({ tracks: tracks(), selectedElements: [ref], scenes: editor.scenes.getScenes() });
	expect(members[0]).toMatchObject({ sourceDuration: t(5) });
	expect(members[0].stretches).toBeUndefined();
	// The content is the same for both: there is one scene to fill.
	editor.timeline.previewTemplates({ sceneIds: [clip().sceneId], change: (scene) => fillByPerson(scene, { title: "Rani" }) });
	expect([editor.timeline.isPreviewActive(), part(content(), "title").params.content, part(content(editor.timeline.getPreviewScenes()), "title").params.content]).toEqual([true, "Sari Wulandari", "Rani"]);
	editor.timeline.commitPreview();
	expect([editor.timeline.isPreviewActive(), part(content(), "title").params.content]).toEqual([false, "Rani"]);
	editor.command.undo();
	expect(part(content(), "title").params.content).toBe("Sari Wulandari");
	expect(halves()).toHaveLength(2);
});

test("a field and a clip that are previewed together are both saved", () => {
	const { editor, ref, clip, content } = placed();
	editor.timeline.previewElementUpdates({ updates: [{ ...ref, patch: { params: { ...clip().params, opacity: 0.5 } } }] });
	editor.timeline.previewTemplates({ sceneIds: [clip().sceneId], change: (scene) => fillByPerson(scene, { title: "Rani" }) });
	editor.timeline.commitPreview();
	expect([clip().params.opacity, part(content(), "title").params.content, editor.timeline.isPreviewActive()]).toEqual([0.5, "Rani", false]);
});

test("a template whose content has a video is not stretched", () => {
	const { editor, ref, tracks, content } = placed();
	const video = { id: "v", type: "video", name: "v", mediaId: "m", startTime: 0, duration: t(5), trimStart: 0, trimEnd: 0, params: {} } as unknown as TimelineElement;
	const withVideo = { ...content(), tracks: { ...content().tracks, main: { ...content().tracks.main, elements: [video] } } } as TScene;
	editor.timeline.changeTemplates({ sceneIds: [withVideo.id], change: () => withVideo });
	expect(buildResizeMembers({ tracks: tracks(), selectedElements: [ref], scenes: editor.scenes.getScenes() })[0].sourceDuration).toBe(t(5));
});
