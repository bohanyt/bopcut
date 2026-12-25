import { expect, test } from "bun:test";
import type { TimelineElement } from "@/timeline/types";
import type { Effect } from "@/effects/types";
import { mediaHere } from "../media-here";
import { changedAttributes, pastedNames, planPasteAttributes } from "../paste-attributes";

const caption = (id: string, content: string, params: Record<string, unknown> = {}) => ({
	id, type: "text", name: id, startTime: 0, duration: 1000, trimStart: 0, trimEnd: 0,
	params: { content, "caption.reveal": false, "caption.revealFade": 0.12, "caption.revealPop": 1, ...params },
}) as unknown as TimelineElement;

test("only the settings the copied clip changed from their defaults are carried, never its text", () => {
	const source = caption("src", "Styled", { "caption.reveal": true, "caption.revealFade": 0.3 });
	expect(changedAttributes(source)).toEqual({ "caption.reveal": true, "caption.revealFade": 0.3 });
});

test("every selected clip of the same kind takes them, keeping its own text; other kinds are skipped", () => {
	const source = caption("src", "Styled", { "caption.reveal": true, "caption.revealFade": 0.3 });
	const audio = { id: "music", type: "audio", name: "music", startTime: 0, duration: 1000, trimStart: 0, trimEnd: 0, params: { volume: 0 } } as unknown as TimelineElement;
	const already = caption("c3", "Third", { "caption.reveal": true, "caption.revealFade": 0.3 });
	const plan = planPasteAttributes({
		source,
		targets: [
			{ track: { id: "captions" }, element: caption("c1", "First") },
			{ track: { id: "captions" }, element: caption("c2", "Second", { "caption.revealFade": 0.3 }) },
			{ track: { id: "captions" }, element: already },
			{ track: { id: "audio" }, element: audio },
		],
	});
	expect(plan.keys).toEqual(["caption.reveal", "caption.revealFade"]);
	expect(plan.updated.map(({ elementId }) => elementId)).toEqual(["c1", "c2", "c3"]);
	expect(plan.skipped).toEqual([{ trackId: "audio", elementId: "music" }]);
	// Only what differs is written; a clip that already matches needs no update.
	expect(plan.updates).toEqual([
		{ trackId: "captions", elementId: "c1", patch: { params: { "caption.reveal": true, "caption.revealFade": 0.3 } } },
		{ trackId: "captions", elementId: "c2", patch: { params: { "caption.reveal": true } } },
	]);
});

const video = (id: string, effects: Effect[] = [], params: Record<string, unknown> = {}) => ({
	id, type: "video", name: id, mediaId: `m-${id}`, startTime: 0, duration: 1000, trimStart: 0, trimEnd: 0, params, effects,
}) as unknown as TimelineElement;
const blur = (id: string, intensity: number, enabled = true): Effect => ({ id, type: "blur", params: { intensity }, enabled });
const glow = (id: string): Effect => ({ id, type: "glow", params: { amount: 10 }, enabled: true });

test("the copied clip's effects come along: one the clip has takes its settings, another is added; pasting again changes nothing", () => {
	const source = video("src", [blur("a", 40), glow("b")], { opacity: 0.5 });
	const paste = (element: TimelineElement) => planPasteAttributes({ source, targets: [{ track: { id: "t" }, element }] });
	const grain: Effect = { id: "own", type: "grain", params: {}, enabled: true };
	const plan = paste(video("x", [grain, blur("mine", 5, false)]));
	const patch = plan.updates[0].patch as { params: unknown; effects: Effect[] };
	expect(plan.effects).toBe(2);
	expect(patch.params).toEqual({ opacity: 0.5 });
	// Its own grain stays; the blur keeps its place and id, so its keyframes stay with it; the glow is new.
	expect(patch.effects.slice(0, 2)).toEqual([grain, blur("mine", 40)]);
	expect(patch.effects[2]).toEqual({ ...glow("b"), id: expect.any(String) });
	expect(patch.effects[2].id).not.toBe("b");
	expect(paste(video("x", patch.effects, { opacity: 0.5 })).updates).toEqual([]);
	// Two of the same kind are two on the other clip as well.
	const twice = planPasteAttributes({ source: video("src", [blur("a", 1), blur("b", 2)]), targets: [{ track: { id: "t" }, element: video("x", [blur("mine", 9)]) }] });
	expect((twice.updates[0].patch as { effects: Effect[] }).effects.map(({ params }) => params.intensity)).toEqual([1, 2]);
});

const shape = (id: string, params: Record<string, unknown>, definitionId = "rectangle") => ({
	id, type: "graphic", name: id, definitionId, startTime: 0, duration: 1000, trimStart: 0, trimEnd: 0, params,
}) as unknown as TimelineElement;
const layer = (id: string, effectType: string, params: Record<string, unknown>) => ({
	id, type: "effect", name: id, effectType, startTime: 0, duration: 1000, trimStart: 0, trimEnd: 0, params,
}) as unknown as TimelineElement;
const pasted = (source: TimelineElement, element: TimelineElement) => planPasteAttributes({ source, targets: [{ track: { id: "t" }, element }] });

test("a shape gives its fill and corners to the same shape, an icon its color but not its picture", () => {
	const source = shape("a", { fill: "#123456", cornerRadius: 30, opacity: 1 });
	expect(pasted(source, shape("b", { fill: "#ffffff" })).updates).toEqual([{ trackId: "t", elementId: "b", patch: { params: { fill: "#123456", cornerRadius: 30 } } }]);
	expect(pastedNames(source)).toHaveLength(2);
	expect(pasted(source, shape("c", {}, "ellipse")).skipped).toHaveLength(1);
	const icon = shape("i", { color: "#123456", iconName: "mdi:star", svg: "<svg/>" }, "icon");
	expect(pasted(icon, shape("j", { iconName: "mdi:heart", svg: "<svg></svg>" }, "icon")).updates[0].patch).toEqual({ params: { color: "#123456" } } as never);
});

test("an adjustment layer gives its settings to a layer of the same effect only", () => {
	const source = layer("a", "blur", { intensity: 61 });
	expect(pasted(source, layer("b", "blur", { intensity: 5 })).updates[0].patch).toEqual({ params: { intensity: 61 } } as never);
	expect(pasted(source, layer("c", "glow", { intensity: 5 })).skipped).toHaveLength(1);
});

test("a setting with keyframes keeps them, and is named", () => {
	const keyed = { ...video("x"), animations: { opacity: { keys: [{ id: "k", time: 0, value: 1 }] } } } as unknown as TimelineElement;
	const plan = pasted(video("src", [], { opacity: 0.5, blendMode: "screen" }), keyed);
	expect(plan.updates).toEqual([{ trackId: "t", elementId: "x", patch: { params: { blendMode: "screen" } } }] as never);
	expect(plan.keyed).toEqual(["params.opacity"]);
	const drawn = { ...shape("s", { fill: "#ffffff" }), animations: { "params.cornerRadius": { keys: [{ id: "k", time: 0, value: 1 }] } } } as unknown as TimelineElement;
	expect(pasted(shape("a", { cornerRadius: 30 }), drawn).updates).toEqual([]);
});

test("a LUT copied in another project is this project's file of the same name, size and time, or it is missing", () => {
	const file = { name: "night.cube", size: 10, lastModified: 5 };
	const editor = { media: { getAssets: () => [{ id: "here", importedFrom: file }] } } as never;
	expect(mediaHere({ editor, mediaIds: ["there", "here"], files: { there: file } })).toEqual(new Map([["there", "here"]]));
	expect(mediaHere({ editor, mediaIds: ["here"], files: undefined })).toEqual(new Map());
	expect(mediaHere({ editor, mediaIds: ["there"], files: { there: { ...file, size: 11 } } })).toBeNull();
});

test("a paste is told by the names the editor shows", () => {
	expect(pastedNames(video("src", [blur("a", 40)], { opacity: 0.5 }))).toEqual(["params.opacity", "settings.blur"]);
});
