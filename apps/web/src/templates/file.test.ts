import { describe, expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import type { ParamValues } from "@/params";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations/version";
import type { CompoundElement, TimelineElement, TScene } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import { TICKS_PER_SECOND } from "@/wasm";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { readTemplateFields } from "./fields";
import { checkTemplateFile, openTemplateFile, sceneOfFile, type TemplateFile } from "./file";
import { PICTURE_LIMITS, toPictureData } from "./picture-data";
import { fieldChoices, guessTiming, otherProperties, pictureBoxes, type SavedPictures, saveProblem, shownContent, toTemplateFile } from "./save";
import { clipList, withClipParams } from "./tracks";

const WIDE = { width: 1920, height: 1080 };
type Json = Record<string, unknown>;

const text = (id: string, content: string, params: ParamValues = {}, more: Partial<TimelineElement> = {}) =>
	({ id, type: "text", name: id, startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params: { content, fontSize: 5, color: "#FFFFFF", ...params }, ...more }) as TimelineElement;
const shape = (id: string, params: ParamValues = {}, more: Partial<TimelineElement> = {}) =>
	({ id, type: "graphic", definitionId: "rectangle", name: id, startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params: { fill: "#C81D34", strokeWidth: 0, ...params }, ...more }) as TimelineElement;
const image = (id: string, mediaId: string, params: ParamValues = {}, more: Partial<TimelineElement> = {}) =>
	({ id, type: "image", mediaId, name: id, startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params: { opacity: 0.9, ...params }, ...more }) as TimelineElement;
const LAYER: Record<string, string> = { text: "text", graphic: "graphic", sticker: "graphic", effect: "effect" };
const scene = (...elements: TimelineElement[]): TScene => ({
	id: "content", name: "Mine", isMain: false, kind: "compound", bookmarks: [], createdAt: new Date(), updatedAt: new Date(),
	tracks: {
		overlay: elements.map((element, index) => ({ id: `layer${index}`, name: "", type: LAYER[element.type] ?? "video", hidden: false, muted: false, elements: [element] })),
		main: { id: "main", name: "Main", type: "video", hidden: false, muted: false, elements: [] }, audio: [],
	} as unknown as TScene["tracks"],
});
const keys = (...at: [seconds: number, value: number][]) => ({ keys: at.map(([seconds, value], index) => ({ id: `k${index}`, time: t(seconds), value, segmentToNext: "linear", tangentMode: "flat" })) }) as never;

const save = (content: TScene, more: Partial<Parameters<typeof toTemplateFile>[0]> = {}): TemplateFile => toTemplateFile({
	content, id: "mine", name: "Mine", group: "titles", frame: WIDE, timing: { in: 0.5, out: 0.5 },
	fields: fieldChoices(content).filter(({ on }) => on).map(({ id, set, name = id }) => ({ id, name, set })), ...more,
});
const json = (file: TemplateFile): Json => JSON.parse(JSON.stringify(file)) as Json;
/** The file of one title on a box; `title` and `box` point to its two clips. */
const raw = () => {
	const file = json(save(scene(text("a", "Episode 12", { "background.enabled": true }), shape("b")))) as Json & { tracks: { overlay: { elements: Json[] }[]; main: Json; audio: unknown[] }; fields: Json[] };
	const [title, box] = file.tracks.overlay.map(({ elements }) => elements[0] as Json & { params: Json });
	return { ...file, title, box } as typeof file & { title: typeof title; box: typeof box } & Record<string, any>;
};
const check = (change: (file: ReturnType<typeof raw>) => void): TemplateFile => {
	const given = raw();
	change(given);
	const { title: _title, box: _box, ...file } = given;
	return checkTemplateFile(file);
};

describe("a file", () => {
	for (const definition of BUILT_IN_TEMPLATES) {
		test(`holds ${definition.id} whole: its clips, fields and timing come back as they were`, () => {
			const { scene: built } = buildTemplate({ definition, frame: WIDE, locale: "en" });
			const file = save(built, { timing: { in: definition.in, out: definition.out } });
			expect([file.duration, file.in, file.out, file.project]).toEqual([definition.duration, definition.in, definition.out, CURRENT_PROJECT_VERSION]);
			expect(checkTemplateFile(json(file))).toEqual(file);
			const back = sceneOfFile(file, "hash");
			const state = (content: TScene) => readTemplateFields(content).map(({ field, kind, value }) => [field.id, kind, value]);
			expect(state(back)).toEqual(state(built));
			const plain = (content: TScene) => clipList(content.tracks).map(({ id: _id, animations, ...clip }) => ({
				...clip, hidden: undefined,
				animations: Object.entries(animations ?? {}).map(([path, data]) => [path, (data as { keys?: { time: number; value: unknown }[] }).keys?.map(({ time, value }) => [time, value])]),
			}));
			expect(JSON.parse(JSON.stringify(plain(back)))).toEqual(JSON.parse(JSON.stringify(plain(built))));
			// Ids are short names, the texts' those of their fields.
			const names = clipList(file.tracks).map(({ id }) => id);
			expect(names).toContain("title");
			expect(names.filter((id) => !/^[a-z]+\d*$/.test(id))).toEqual([]);
		});
	}

	test("what it does not know is refused, and the message names it", () => {
		const said = (change: (file: ReturnType<typeof raw>) => void) => {
			try { check(change); return "accepted"; } catch (error) { return (error as Error).message; }
		};
		expect(said(() => {})).toBe("accepted");
		expect(said((file) => { file.title.mediaId = "x"; })).toContain("mediaId");
		expect(said((file) => { file.title.type = "video"; })).toContain("video");
		expect(said((file) => { file.title.params.onload = "x"; })).toContain("onload");
		expect(said((file) => { file.title.params.__proto__x = 1; })).toContain("__proto__x");
		expect(said((file) => { file.title.params.color = "url(https://example.com/a.png)"; })).toContain("color");
		expect(said((file) => { file.title.params.fontFamily = "x\"; src: url(https://example.com/f.woff)"; })).toContain("fontFamily");
		expect(said((file) => { file.title.params.fontSize = "5"; })).toContain("fontSize");
		expect(said((file) => { file.title.params.content = "x".repeat(2001); })).toContain("2000");
		expect(said((file) => { file.title.params["animation.in"] = "explode"; })).toContain("explode");
		expect(said((file) => { file.box.definitionId = "iframe"; })).toContain("iframe");
		expect(said((file) => { file.box.animations = { "params.nothing": { keys: [] } }; })).toContain("params.nothing");
		expect(said((file) => { file.box.animations = { opacity: { keys: [{ time: 0, value: null, segmentToNext: "linear", tangentMode: "flat" }] } }; })).toContain("opacity");
		expect(said((file) => { file.box.effects = [{ id: "e", type: "shell", params: {} }]; })).toContain("shell");
		expect(said((file) => { file.box.effects = [{ id: "e", type: "blur", params: { intensity: 5, src: "x" } }]; })).toContain("src");
		expect(said((file) => { file.box.masks = [{ id: "m", type: "image", params: {} }]; })).toContain("mask");
		expect(said((file) => { file.box.masks = [{ id: "m", type: "ellipse", params: { href: "x" } }]; })).toContain("href");
		expect(said((file) => { file.box.attachedTo = { to: ["gone"], rest: {} }; })).toContain("attached");
		expect(said((file) => { file.box.id = "../x"; })).toContain("name of its own");
		expect(said((file) => { file.box.id = file.title.id; })).toContain("two clips");
		expect(said((file) => { file.tracks.audio = [{}]; })).toContain("sound");
		expect(said((file) => { file.fields[0].set = [{ element: "title", param: "nothing" }]; })).toContain("not there");
		expect(said((file) => { file.id = "../../etc"; })).toContain("id");
		expect(said((file) => { file.name = ""; })).toContain("name");
		expect(said((file) => { file.sounds = {}; })).toContain("sounds");
		expect(said((file) => { file.strip = "data:image/svg+xml;base64,PHN2Zz4="; })).toContain("WebP");
		expect(said((file) => { file.strip = `data:image/webp;base64,${btoa("<svg onload=alert(1)>")}`; })).toContain("WebP");
		expect(said((file) => { file.frame = { width: 1e9, height: 1080 }; })).toContain("frame");
		expect(said((file) => { file.format = "other"; })).toContain("not a bopcut template");
		expect(said((file) => { file.project = CURRENT_PROJECT_VERSION + 1; })).toContain("newer bopcut");
		expect(said((file) => { file.v = 2; })).toContain("newer bopcut");
	});

	test("too much of it is refused", () => {
		const many = (count: number) => save(scene(...Array.from({ length: count }, (_, index) => shape(`s${index}`))), { fields: [] });
		expect(many(60).tracks.overlay).toHaveLength(60);
		expect(() => many(61)).toThrow("60");
		const points = (count: number) => save(scene(shape("a", {}, { animations: { opacity: keys(...Array.from({ length: count }, (_, index): [number, number] => [index / 1000, 0.5])) } })), { fields: [] });
		expect(points(2000).duration).toBe(4);
		expect(() => points(2001)).toThrow("2000");
		expect(() => save(scene(text("a", "Long", {}, { duration: t(31) })))).toThrow("30 seconds");
		expect(() => save(scene())).toThrow("empty");
	});

	test("numbers stay within the property's own limits, and are not rounded to its steps", () => {
		const file = check(({ title, box }) => {
			title.params.opacity = 7;
			title.params["transform.positionX"] = 12.34567;
			title.params["transform.scaleX"] = -1.234567;
			box.animations = { opacity: { keys: [{ time: 0, value: 9, segmentToNext: "linear", tangentMode: "flat" }] } };
		});
		const [title, box] = clipList(file.tracks);
		expect([title.params.opacity, title.params["transform.positionX"], title.params["transform.scaleX"]]).toEqual([1, 12.34567, -1.234567]);
		expect((box.animations!.opacity as { keys: { value: number }[] }).keys[0].value).toBe(1);
	});

	test("what its clips do by themselves is kept, and a rule this bopcut does not know is refused", () => {
		const rules = [{ kind: "sway", amount: 20, seconds: 3 }, { kind: "wiggle", amount: 4, perSecond: 2, seed: 9, shift: 1200 }, { kind: "spring", past: 0.4, settle: 0.5 }, { kind: "loop", mode: "mirror" }];
		const given = (rule: unknown) => check(({ box }) => { box.animations = { "transform.positionY": { ...keys([0, 0], [1, 5]) as object, rule } }; });
		for (const rule of rules) expect((clipList(given(rule).tracks)[1].animations!["transform.positionY"] as { rule?: unknown }).rule).toEqual(rule);
		expect(() => given({ kind: "sway", amount: 20 })).toThrow("seconds");
		expect(() => given({ kind: "sway", amount: -1, seconds: 3 })).toThrow("amount");
		expect(() => given({ kind: "run", code: "x" })).toThrow("not a rule this bopcut knows");
	});

	test("clips attached to one another keep it, and one attached to itself is refused", () => {
		const rest = { x: 1, y: 2, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 };
		const file = save(scene(text("a", "Hi", {}, { attachedTo: { to: ["b"], rest } }), shape("b")));
		expect(clipList(file.tracks)[0].attachedTo).toEqual({ to: ["shape"], rest });
		expect(() => save(scene(text("a", "Hi", {}, { attachedTo: { to: ["b"], rest } }), shape("b", {}, { attachedTo: { to: ["a"], rest } })))).toThrow("attached to itself");
	});

	test("one of an older project format is brought up to date", async () => {
		const file = json(save(scene(text("a", "Episode 12"))));
		const opened = await openTemplateFile({ ...file, project: CURRENT_PROJECT_VERSION - 1 });
		expect(opened).toEqual(checkTemplateFile(file));
		expect(() => checkTemplateFile({ ...file, project: CURRENT_PROJECT_VERSION - 1 })).toThrow("project format");
		await expect(openTemplateFile({ ...file, project: CURRENT_PROJECT_VERSION + 1 })).rejects.toThrow("newer bopcut");
	});

	test("its pictures go along under short names, each in a box of its own shape", () => {
		const png = toPictureData(new Uint8Array(createCanvas(40, 20).toBuffer("image/png")));
		const pictures: SavedPictures = new Map([
			["media-1", { picture: { type: "image/png", data: png, name: "logo.png" }, shape: 2, whole: true }],
			["media-2", { picture: { type: "image/png", data: png, name: "photo.png" }, shape: 1.5, whole: false }],
		]);
		const content = scene(text("a", "Hi"), image("b", "media-2"), image("c", "media-1"), image("d", "media-1", { "box.shape": 1, "box.fit": "cover" }), image("e", "", { "box.shape": 3 }, { hidden: true }));
		const boxes = pictureBoxes(content.tracks, pictures);
		// One that has a box keeps it.
		expect(boxes).toEqual({ b: { "box.shape": 1.5, "box.fit": "cover" }, c: { "box.shape": 2, "box.fit": "contain" } });
		const boxed = { ...content, tracks: withClipParams(content.tracks, boxes) };
		const file = save(boxed, { pictures });
		expect(Object.entries(file.pictures!).map(([key, { name }]) => [key, name])).toEqual([["picture1", "photo.png"], ["picture2", "logo.png"]]);
		expect(clipList(file.tracks).flatMap((clip) => (clip.type === "image" ? [[clip.id, clip.mediaId, clip.params["box.shape"], clip.params["box.fit"] ?? "none"]] : []))).toEqual([
			["picture", "picture1", 1.5, "cover"], ["picture2", "picture2", 2, "contain"], ["picture3", "picture2", 1, "cover"], ["picture4", "", 3, "none"],
		]);
		expect(JSON.stringify(file)).not.toContain("media-");
		expect(checkTemplateFile(json(file))).toEqual(file);
		expect(() => save(boxed)).toThrow();
	});

	test("the clip that shows it brings its place and its moves, when it has any", () => {
		const clip = { id: "c", type: "compound", name: "Mine", sceneId: "content", startTime: t(9), duration: t(4), trimStart: t(0), trimEnd: t(0), params: { "transform.positionX": 0, opacity: 1, "animation.in": "none" } } as unknown as CompoundElement;
		const content = scene(text("a", "Hi"));
		expect(save(content, { clip }).clip).toBeUndefined();
		const moved = save(content, { clip: { ...clip, agentId: "x", params: { ...clip.params, "transform.positionX": 300, "animation.in": "fade" }, animations: { opacity: keys([0, 0], [1, 1]) } } as CompoundElement });
		expect(moved.clip!.params).toEqual({ "transform.positionX": 300, "animation.in": "fade" });
		expect(Object.keys(moved.clip!.animations!)).toEqual(["opacity"]);
		expect(JSON.stringify(moved)).not.toContain("agentId");
	});
});

describe("what can be filled in", () => {
	const choices = (content: TScene) => fieldChoices(content).map(({ id, kind, value, set, on }) => [id, kind, value, set.map(({ element, param, as }) => `${element}.${param}${as ? ` as ${as}` : ""}`), on]);

	test("every text is ticked, the largest is the title; colors of one value are one field, plain ones not ticked", () => {
		const content = scene(
			text("small", "with Rani", { fontSize: 3, "transform.positionY": 200 }), text("big", "Episode 12", { fontSize: 8, color: "#c81d34" }), text("note", "Every Friday", { fontSize: 2, "transform.positionY": 300 }),
			shape("bar"), shape("line", { fill: "#1D4ED8", stroke: "#00FF00" }),
		);
		expect(choices(content)).toEqual([
			["title", "text", "Episode 12", ["big.content"], true],
			["subtitle", "text", "with Rani", ["small.content"], true],
			["text3", "text", "Every Friday", ["note.content"], true],
			["color1", "color", "#C81D34", ["big.color", "bar.fill"], true],
			["color2", "color", "#1D4ED8", ["line.fill"], true],
			["color3", "color", "#FFFFFF", ["small.color", "note.color"], false],
		]);
	});

	test("the same words twice are one field, and a text on its own box turns black or white with it", () => {
		const boxed = { "background.enabled": true, "background.color": "#FFC914", color: "#111111" };
		expect(choices(scene(text("a", "Follow", boxed), text("b", "Follow", boxed)))).toEqual([
			["title", "text", "Follow", ["a.content", "b.content"], true],
			["color1", "color", "#FFC914", ["a.background.color", "a.color as ink", "b.background.color", "b.color as ink"], true],
		]);
	});

	test("a color that cannot be seen, or that has keyframes, is not offered", () => {
		const content = scene(text("a", "Hi", { "background.color": "#FF0000", "shadow.color": "#00FF00", "shadow.opacity": 0 }), shape("b", { fill: "#0000FF" }, {
			animations: { "params.fill": { r: keys([0, 1]), g: keys([0, 1]), b: keys([0, 1]), a: keys([0, 1]) } as never },
		}));
		expect(choices(content).map(([id]) => id)).toEqual(["title", "color1"]);
		expect(choices(content)[1]).toEqual(["color1", "color", "#FFFFFF", ["a.color"], false]);
	});

	test("a template keeps the fields it has; what it did not offer is there, not ticked", () => {
		const { scene: built } = buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: WIDE, locale: "en" });
		const found = fieldChoices(built);
		const has = built.template!.fields.map(({ id }) => id);
		expect(found.filter(({ on }) => on).map(({ id }) => id)).toEqual(has);
		expect(found.filter(({ on }) => on).map(({ name, fits }) => [name, fits])).toEqual(built.template!.fields.map(({ name, fits }) => [name, fits]));
		expect(new Set(found.map(({ id }) => id)).size).toBe(found.length);
	});

	test("every picture is ticked, one field for each, as they are read", () => {
		const content = scene(image("later", "photo", {}, { startTime: t(2) }), image("a", "logo"), image("b", "logo", { "transform.positionY": 300 }), image("empty", ""));
		expect(choices(content)).toEqual([["picture", "picture", "logo", ["a.mediaId", "b.mediaId"], true], ["picture2", "picture", "photo", ["later.mediaId"], true]]);
		expect(fieldChoices(content).map(({ as, number }) => [as, number])).toEqual([["picture", 1], ["picture", 2]]);
		// One that has fields keeps them as they are: a picture added since is offered, not ticked.
		const had = { ...content, template: { name: "Mine", frame: WIDE, in: t(0), out: t(0), fields: [{ id: "logo", name: "Logo", set: [{ element: "a", param: "mediaId" }, { element: "b", param: "mediaId" }] }] } };
		expect(choices(had)).toEqual([["logo", "picture", "logo", ["a.mediaId", "b.mediaId"], true], ["picture", "picture", "photo", ["later.mediaId"], false]]);
	});

	test("a field keeps only the clips that are still there", () => {
		const both = { ...scene(text("a", "Follow"), text("b", "Follow", {}, { duration: t(1) })), template: { name: "Mine", frame: WIDE, in: t(0), out: t(0), fields: [{ id: "title", name: "Title", set: [{ element: "a", param: "content" }, { element: "b", param: "content" }] }] } };
		const piece = shownContent(both, { trimStart: t(2), duration: t(2) });
		expect(choices(piece)[0]).toEqual(["title", "text", "Follow", ["a.content"], true]);
		expect(save(piece).fields).toEqual([{ id: "title", name: "Title", set: [{ element: "title", param: "content" }] }]);
	});

	test("the other settings of a clip are offered by kind, without those taken or animated", () => {
		const content = scene(text("a", "Hi", {}, { animations: { opacity: keys([0, 0], [1, 1]) } }));
		const offered = otherProperties(clipList(content.tracks)[0], fieldChoices(content)).map(({ param }) => param.key);
		for (const key of ["hidden", "fontSize", "fontFamily", "textAlign", "transform.positionX"]) expect(offered).toContain(key);
		for (const key of ["content", "color", "opacity"]) expect(offered).not.toContain(key);
	});
});

test("the start and the end are guessed from what moves", () => {
	const seconds = ({ in: start, out: end }: { in: number; out: number }) => [start / TICKS_PER_SECOND, end / TICKS_PER_SECOND];
	expect(seconds(guessTiming(scene(text("a", "Hi"))))).toEqual([0, 0]);
	expect(seconds(guessTiming(scene(text("a", "Hi", {}, { animations: { opacity: keys([0, 0], [0.5, 1], [3.5, 1], [4, 0]) } }), shape("b", { "animation.in": "pop", "animation.inDuration": 0.75 }))))).toEqual([0.75, 0.5]);
	// One that comes later, and one that goes before the end.
	expect(seconds(guessTiming(scene(text("a", "Hi"), shape("b", {}, { startTime: t(1), duration: t(2) }))))).toEqual([1, 1]);
});

test("what is in the way is named", () => {
	const clip = (type: string, name: string, more: object = {}) => ({ id: name, type, name, startTime: t(0), duration: t(2), trimStart: t(0), trimEnd: t(0), params: {}, ...more }) as unknown as TimelineElement;
	expect(saveProblem(scene(text("a", "Hi")))).toBeNull();
	expect(saveProblem(scene(text("a", "Hi"), clip("video", "beach.mp4")))).toEqual({ why: "video", name: "beach.mp4" });
	const media = [...Array.from({ length: 9 }, (_, index) => `p${index}.png`), "hat.glb", "wave.json"].map((name) => ({ id: name, file: new File([], name) }));
	const shows = (...ids: string[]) => saveProblem(scene(...ids.map((mediaId) => clip("image", `the ${mediaId}`, { mediaId }))), media);
	expect([shows("p0.png", ""), shows("gone"), shows("p0.png", "hat.glb"), shows("wave.json")]).toEqual([null, { why: "missing", name: "the gone" }, { why: "drawn", name: "the hat.glb" }, { why: "drawn", name: "the wave.json" }]);
	const all = media.slice(0, 9).map(({ id }) => id);
	expect([shows(...all.slice(0, PICTURE_LIMITS.count), all[0]), shows(...all)]).toEqual([null, { why: "pictures" }]);
	expect(saveProblem(scene(clip("compound", "Group 1")))).toEqual({ why: "compound", name: "Group 1" });
	expect(saveProblem(scene(clip("audio", "ding.mp3")))).toEqual({ why: "sound", name: "ding.mp3" });
	expect(saveProblem(scene(shape("b", {}, { effects: [{ id: "e", type: "lut", params: { mediaId: "m" }, enabled: true }] })))).toEqual({ why: "lut", name: "b" });
	expect(saveProblem(scene(text("a", "Hi", {}, { transitionOf: "b", agentId: "b~wipe" } as never)))).toEqual({ why: "transition", name: "a" });
	expect(saveProblem(scene(text("a", "Hi", {}, { transitionOf: "b", agentId: "b~crossfade" } as never)))).toBeNull();
	expect(saveProblem(scene())).toEqual({ why: "empty" });
	expect(saveProblem(scene(text("a", "Hi", {}, { duration: t(40) })))).toEqual({ why: "long" });
});

test("a clip that was cut is saved as the piece it shows", () => {
	const content = scene(text("a", "Hi", {}, { animations: { opacity: keys([0, 0], [0.5, 1], [3.5, 1], [4, 0]) } }), shape("early", {}, { duration: t(1) }));
	expect(shownContent(content, { trimStart: t(0), duration: t(4) })).toBe(content);
	const piece = shownContent(content, { trimStart: t(1), duration: t(2) });
	expect(clipList(piece.tracks).map(({ id, startTime, duration }) => [id, Number(startTime), Number(duration)])).toEqual([["a", 0, Number(t(2))]]);
	expect(save(piece).duration).toBe(2);
});
