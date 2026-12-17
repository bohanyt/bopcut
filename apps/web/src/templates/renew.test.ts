import { expect, test } from "bun:test";
import { BOX_FIT, BOX_SHAPE } from "@/media/picture-box";
import type { CompoundElement, SceneTracks, TimelineElement, TScene } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { fillByPerson, fillTemplate, fitByPerson, readTemplateFields } from "./fields";
import { olderCopies } from "./newer";
import { keepFilledIn, renewedTemplate } from "./renew";
import { stretchTemplate } from "./stretch";
import { clipList, mapClips } from "./tracks";

const FRAME = { width: 1920, height: 1080 };
const definition = BUILT_IN_TEMPLATES.find(({ id }) => id === "margin-name")!;
const placed = (agentId?: string) => buildTemplate({ definition, frame: FRAME, locale: "en", duration: 5, agentId }).scene;
/** The same design with other words, another accent and a longer start. */
const newer = (agentId?: string) => {
	const scene = fillTemplate(placed(agentId), { title: "Full name", subtitle: "Role", accent: "#00AA55" });
	return { ...scene, template: { ...scene.template!, from: { id: "margin-name", hash: "2" }, in: t(1) } };
};
const values = (scene: TScene) => Object.fromEntries(readTemplateFields(scene).map(({ field, value }) => [field.id, value]));

test("what was filled in stays, and what was the design's own is the new design's to say", () => {
	const before = fillTemplate(placed(), { title: "Rani" });
	const after = keepFilledIn(before, newer());
	expect(values(after)).toMatchObject({ title: "Rani", subtitle: "Role", accent: "#00AA55" });
	expect(after.template).toMatchObject({ from: { hash: "2" }, in: t(1) });
	// Given, though it is what the design says too: theirs.
	const given = buildTemplate({ definition, frame: FRAME, locale: "en", values: { title: String(values(placed()).title) } }).scene;
	expect(values(keepFilledIn(given, newer()))).toMatchObject({ title: values(placed()).title!, subtitle: "Role" });
	// Of a clip from before that was noted nothing is known: all it has stays.
	const { made: _, ...from } = before.template!.from!;
	expect(values(keepFilledIn({ ...before, template: { ...before.template!, from } }, newer()))).toMatchObject({ title: "Rani", subtitle: values(before).subtitle!, accent: values(before).accent! });
});

test("a start or an end the person set keeps its length, the other is the new design's", () => {
	const before = placed();
	const own = stretchTemplate(before, t(5), { in: t(0.3), out: before.template!.out });
	expect(keepFilledIn(own, newer()).template).toMatchObject({ in: t(0.3), out: newer().template!.out });
	// Where it is not noted what the design had, both are the clip's own.
	const { made: _, ...from } = own.template!.from!;
	expect(keepFilledIn({ ...own, template: { ...own.template!, from } }, newer()).template).toMatchObject({ in: t(0.3), out: before.template!.out });
});

test("what the new version does not have, animates, or has as something else is left", () => {
	const before = fillTemplate(placed(), { title: "Rani", subtitle: "Diver", accent: "#123456" });
	const fresh = newer();
	const [accent] = fresh.template!.fields.find(({ id }) => id === "accent")!.set;
	const changed: TScene = {
		...fresh,
		template: { ...fresh.template!, fields: fresh.template!.fields.filter(({ id }) => id !== "subtitle").map((field) => (field.id === "title" ? { ...field, set: [accent] } : field)) },
	};
	const after = keepFilledIn(before, changed);
	expect([values(after).title, values(after).accent, "subtitle" in values(after)]).toEqual(["#123456", "#123456", false]);
});

test("what the person filled in of an agent's template is noted as theirs again; what the agent filled in is not", () => {
	const before = fillByPerson(fillTemplate(placed("guest"), { subtitle: "Diver" }), { title: "Rani" });
	const after = keepFilledIn(before, newer("guest"));
	expect(values(after)).toMatchObject({ title: "Rani", subtitle: "Diver" });
	expect(clipList(after.tracks).filter(({ humanFields }) => humanFields?.length).map(({ agentId, humanFields }) => [agentId, humanFields])).toEqual([["guest.title", ["params.content"]]]);
});

test("made again, the clips both versions have keep their ids, and what refers to them goes along", () => {
	const ids = (scene: TScene) => clipList(scene.tracks).map(({ id }) => id);
	const targets = (scene: TScene) => scene.template!.fields.flatMap(({ set }) => set.map(({ element }) => element));
	for (const agentId of ["guest", undefined]) for (const keep of [true, false]) {
		const before = placed(agentId);
		const after = renewedTemplate({ scene: before, design: definition, locale: "en", agentId, keep });
		expect([ids(after).sort(), targets(after).sort()]).toEqual([ids(before).sort(), targets(before).sort()]);
		expect(values(after)).toEqual(values(before));
	}
	// One that is gone is made anew.
	const before = placed();
	const [gone] = ids(before);
	const overlay = before.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).filter(({ id }) => id !== gone) }) as typeof track);
	const after = renewedTemplate({ scene: { ...before, tracks: { ...before.tracks, overlay } }, design: definition, locale: "en", keep: true });
	expect([ids(after).length, ids(after).includes(gone), new Set(ids(after)).size]).toEqual([ids(before).length, false, ids(before).length]);
});

test("how a picture lies in its box stays, with the picture and without", () => {
	const image = (mediaId: string, fit: string) => ({ id: "logo", type: "image", name: "logo", mediaId, startTime: 0, duration: t(5), trimStart: 0, trimEnd: 0, params: { [BOX_SHAPE]: 2, [BOX_FIT]: fit } }) as unknown as TimelineElement;
	const scene = (element: TimelineElement, made: string): TScene => ({
		...placed(), tracks: { overlay: [], audio: [], main: { id: "main", type: "video", name: "Main", muted: false, hidden: false, elements: [element] } } as unknown as SceneTracks,
		template: { name: "x", frame: FRAME, in: t(0), out: t(0), from: { id: "x", hash: "1", made: { in: t(0), out: t(0), values: { logo: made } } }, fields: [{ id: "logo", name: "Logo", set: [{ element: "logo", param: "mediaId" }] }] },
	});
	const fresh = scene(image("new", "contain"), "new");
	const seen = (before: TScene) => clipList(keepFilledIn(before, fresh).tracks).map((clip) => [(clip as { mediaId: string }).mediaId, clip.params[BOX_FIT]]);
	expect(seen(scene(image("mine", "cover"), "old"))).toEqual([["mine", "cover"]]);
	expect(seen(fitByPerson(scene(image("old", "contain"), "old"), "logo", "cover"))).toEqual([["new", "cover"]]);
});

test("the clips of an older version are counted, the halves of a split one too, without the locked and the unused", () => {
	const clip = (id: string, sceneId: string, more: object = {}) => ({ id, sceneId, type: "compound", startTime: 0, duration: t(5), params: {}, ...more }) as unknown as CompoundElement;
	const content = (id: string, hash: string, from = "margin-name"): TScene => ({ ...placed(), id, template: { ...placed().template!, from: { id: from, hash } } });
	const host = (elements: CompoundElement[], locked = false): TScene => ({ ...placed(), id: crypto.randomUUID(), template: undefined, tracks: { overlay: [{ id: "v", type: "video", name: "V", elements, locked }], main: { id: "m", type: "video", name: "Main", elements: [] }, audio: [] } as unknown as SceneTracks });
	const scenes = [
		content("a", "1"), content("b", "1"), content("c", "2"), content("d", "1", "other"), content("unused", "1"), content("shut", "1"), content("track", "1"), { ...content("inside", "1"), tracks: mapClips(placed().tracks, (element) => ({ ...element, locked: true })) },
		host([clip("1", "a"), clip("2", "a"), clip("3", "c"), clip("4", "d"), clip("5", "shut", { locked: true }), clip("8", "inside")]), host([clip("6", "b")]), host([clip("7", "track")], true),
	];
	expect(olderCopies(scenes, { id: "margin-name", version: "2" })).toEqual({ sceneIds: ["a", "b"], clips: 3 });
});
