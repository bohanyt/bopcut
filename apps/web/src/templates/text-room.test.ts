import { expect, test } from "bun:test";
import type { TextElement, TScene } from "@/timeline";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { boxPadding, fitToFrame, textRoom } from "./fit-frame";
import { fieldChoices } from "./save";
import { findTextRoom } from "./text-room";
import { clipList, withClipParams } from "./tracks";
import type { TemplateField } from "./types";

const FRAME = { width: 1920, height: 1080 };
const { scene } = buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: FRAME, locale: "en" });
const texts = clipList(scene.tracks).filter((element): element is TextElement => element.type === "text");
/** A design of one or more texts as typed: without a width of their own. */
function design(params: Record<string, string | number | boolean>[], more: Partial<TextElement> = {}, space?: "3d") {
	const made = params.map((given, index) => ({
		...texts[0], id: `t${index}`, animations: undefined, attachedTo: undefined, ...more,
		params: { ...texts[0].params, "fit.width": 0, "fit.lines": 0, "background.enabled": false, "transform.positionX": 0, textAlign: "center", ...given },
	})) as TextElement[];
	const tracks: TScene["tracks"] = { ...scene.tracks, overlay: made.map((element) => ({ ...scene.tracks.overlay[0], id: `track-${element.id}`, elements: [element] })) as TScene["tracks"]["overlay"] };
	const fields: TemplateField[] = made.map(({ id }) => ({ id, name: id, set: [{ element: id, param: "content" }] }));
	return { content: { tracks, space }, fields, made };
}
/** 40 pixels a letter. */
const widthOf = ({ params }: TextElement) => {
	expect([params["background.enabled"], params["fit.width"]]).toEqual([false, 0]);
	return 40 * Math.max(...String(params.content).split("\n").map((line) => line.length));
};

test("a text alone can be as wide as the frame has room for, and take one more line", () => {
	const { content, fields, made } = design([{ content: "Hello all!" }]);
	const found = findTextRoom({ content, fields, frame: FRAME, widthOf });
	const width = Math.ceil(textRoom(made[0].params, FRAME.width));
	expect(width).toBeGreaterThan(1500);
	expect(found.room).toEqual({ t0: { "fit.width": width, "fit.lines": 2 } });
	expect(found.fields[0].fits).toBe(2 * Math.floor(width / 40));
	expect(fields[0].fits).toBeUndefined();
	const placed = clipList(withClipParams(content.tracks, found.room))[0];
	expect(placed.params).toEqual({ ...made[0].params, "fit.width": width, "fit.lines": 2 });
});

test("beside other texts it keeps its lines, and one that is wider than its room is not squeezed", () => {
	const { content, fields } = design([{ content: "Two\nlines" }, { content: "x".repeat(60) }]);
	const { room, fields: filled } = findTextRoom({ content, fields, frame: FRAME, widthOf });
	expect([room.t0["fit.lines"], room.t1["fit.lines"], room.t1["fit.width"]]).toEqual([2, 1, 2401]);
	expect(filled[1].fits).toBe(60);
	expect(filled[0].fits).toBe(2 * Math.floor(Number(room.t0["fit.width"]) / 40));
});

test("a width that was there stays, and how many letters fit is measured again", () => {
	const { content, fields } = design([{ content: "Hello all!", "fit.width": 600, "fit.lines": 2 }]);
	const { room, fields: filled } = findTextRoom({ content, fields, frame: FRAME, widthOf });
	expect([room, filled[0].fits]).toEqual([{}, 30]);
	expect(findTextRoom({ content, fields: [{ ...fields[0], fits: 12 }], frame: FRAME, widthOf }).fields[0].fits).toBe(30);
	expect(findTextRoom({ content, fields: [{ ...fields[0], fits: 12 }], frame: FRAME, widthOf: () => null }).fields[0].fits).toBe(12);
});

test("the padding of its box counts in its width, also of one that is clear; with any number of lines any text fits", () => {
	const box = { "background.enabled": true, "background.color": "transparent", "background.paddingX": 30, fontSize: 15 };
	const wide = design([{ content: "x".repeat(50), ...box }]);
	expect(findTextRoom({ ...wide, frame: FRAME, widthOf }).room).toEqual({ t0: { "fit.width": 50 * 40 + 2 * 30 + 1, "fit.lines": 2 } });
	const own = (lines: number) => {
		const { content, fields } = design([{ content: "Two\nlines", ...box, "fit.width": 460, "fit.lines": lines }]);
		return findTextRoom({ content, fields, frame: FRAME, widthOf }).fields[0].fits;
	};
	expect([own(0), own(1), own(3)]).toEqual([undefined, 20, 30]);
});

test("in a narrower frame fewer letters fit", () => {
	const { content, fields } = design([{ content: "Hello all!", "fit.width": 1200, "fit.lines": 2 }]);
	const of = (width: number, height: number) => fitToFrame({ ...scene, ...content, template: { name: "x", frame: FRAME, in: 0, out: 0, fields: [{ ...fields[0], fits: 40 }] } } as TScene, { width, height });
	const tall = of(1080, 1920);
	expect(Number(clipList(tall.tracks)[0].params["fit.width"])).toBe(Math.round(0.92 * 1080));
	expect(tall.template!.fields[0].fits).toBe(Math.round((40 * Math.round(0.92 * 1080)) / 1200));
	expect([of(3840, 2160), of(1280, 720)].map(({ template }) => template!.fields[0].fits)).toEqual([40, 40]);
});

test("one that is turned, carried, in 3D or a caption stays as typed, and so does one that cannot be measured", () => {
	const none = (made: ReturnType<typeof design>, measure: Parameters<typeof findTextRoom>[0]["widthOf"] = widthOf) => {
		const found = findTextRoom({ content: made.content, fields: made.fields, frame: FRAME, widthOf: measure });
		expect([found.room, found.fields]).toEqual([{}, made.fields]);
	};
	const words = { content: "Hello all!" };
	none(design([{ ...words, "transform.rotate": 12 }]));
	none(design([words], { attachedTo: "other" } as never));
	none(design([words], {}, "3d"));
	none(design([words], { caption: { words: [] } } as never));
	none(design([words]), () => null);
	// A field of something else than words asks for no room.
	const { content, fields } = design([words]);
	expect(findTextRoom({ content, fields: [{ ...fields[0], set: [{ element: "t0", param: "color" }] }], frame: FRAME, widthOf }).room).toEqual({});
	expect(fieldChoices({ ...scene, tracks: content.tracks }).some(({ id }) => id === "title")).toBe(true);
});
