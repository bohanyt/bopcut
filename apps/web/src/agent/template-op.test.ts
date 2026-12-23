import { describe, expect, mock, test } from "bun:test";
import { BUILT_IN_TEMPLATES } from "@/templates/built-in";
import { listTemplates } from "@/templates/catalog";
import type { OwnTemplate } from "@/templates/build-own";
import { fillByPerson, readTemplateFields } from "@/templates/fields";
import { fieldChoices, toTemplateFile } from "@/templates/save";
import { buildTemplate } from "@/templates/build";
import { getChannelKeys } from "@/templates/test-keys";
import { mapClips } from "@/templates/tracks";
import { recordHumanTrackEdit } from "@/timeline/human-fields";
import { calculateTotalDuration, type CompoundElement, type TimelineElement, type TScene } from "@/timeline";
import { fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { ownTemplatesForDraft } = await import("./own-templates");
const { buildSceneSnapshot } = await import("./snapshot");
const { fieldsMapOf } = await import("./stale");

const run = (scenes: TScene[], ops: object | object[], more: Partial<Parameters<typeof computeAgentDraft>[0]> = {}) => computeAgentDraft({
	scenes, rootSceneId: "main", ops: [ops].flat() as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, ...more,
});
const GUEST = { op: "template", template: "margin-name", agent_id: "guest", start: 2, duration: 4, fields: { title: "Budi Santoso", subtitle: "Chef" } };
const MATCH = { agentId: "guest" };
const all = ({ tracks }: TScene) => [...tracks.overlay, tracks.main, ...tracks.audio].flatMap(({ elements }) => elements as TimelineElement[]);
const clipOf = (scenes: TScene[], agentId = "guest") => all(getHost(scenes)).find((element) => element.agentId === agentId) as CompoundElement;
const contentOf = (scenes: TScene[], agentId = "guest") => scenes.find(({ id }) => id === clipOf(scenes, agentId).sceneId)!;
const filled = (scenes: TScene[], agentId = "guest") => Object.fromEntries(readTemplateFields(contentOf(scenes, agentId)).map(({ field, value }) => [field.id, value]));
const trackOf = (scenes: TScene[], agentId = "guest") => getHost(scenes).tracks.overlay.findIndex(({ elements }) => elements.some((element) => element.agentId === agentId));
const placed = () => run(fixture(), GUEST).scenes;
/** The person types in the editor's field after the agent's snapshot. */
const typed = (scenes: TScene[], values: Record<string, unknown>) => {
	const { id } = contentOf(scenes);
	return scenes.map((scene) => (scene.id === id ? fillByPerson(scene, values) : scene));
};

describe("the template op", () => {
	test("puts a design on a layer above the pictures, filled in and as long as asked", () => {
		const out = run(fixture(), GUEST);
		expect(out.results[0]).toMatchObject({ ok: true, agentId: "guest", track: "Templates", element: { agentId: "guest" } });
		expect(out.results[0].warnings).toBeUndefined();
		const clip = clipOf(out.scenes);
		expect(clip).toMatchObject({ type: "compound", startTime: t(2), duration: t(4), trimStart: 0, trimEnd: 0, sourceDuration: t(4) });
		expect(trackOf(out.scenes)).toBe(0);
		const content = contentOf(out.scenes);
		expect(calculateTotalDuration({ tracks: content.tracks })).toBe(t(4));
		expect(filled(out.scenes)).toMatchObject({ title: "Budi Santoso", subtitle: "Chef", accent: "#C81D34" });
		expect(all(content).map(({ agentId }) => agentId).sort()).toEqual(["guest.subtitle", "guest.title"]);
		expect(out.results[0].sceneId).toBe(content.id);
	});

	test("is laid out for the frame of the timeline, also inside another compound clip", () => {
		const out = run(fixture(), [GUEST, { ...GUEST, agent_id: "nested", track: { name: "Names", compound: { agentId: "guest" } } }], { canvas: { width: 1080, height: 1920 } });
		expect(out.results.map(({ ok }) => ok)).toEqual([true, true]);
		expect(contentOf(out.scenes).template?.frame).toEqual({ width: 1080, height: 1920 });
		expect(all(contentOf(out.scenes)).some(({ agentId }) => agentId === "nested")).toBe(true);
	});

	test("the next one shares the layer when it is free, and goes above it when it is not", () => {
		const out = run(fixture(), [GUEST, { ...GUEST, agent_id: "later", start: 8 }, { ...GUEST, agent_id: "same-time", start: 3 }]);
		expect(getHost(out.scenes).tracks.overlay.slice(0, 2).map(({ elements }) => elements.map(({ agentId }) => agentId))).toEqual([["same-time"], ["guest", "later"]]);
		const layers = (more: object) => {
			const { scenes } = run(out.scenes, { ...GUEST, agent_id: "fourth", ...more });
			return [trackOf(scenes, "fourth"), getHost(scenes).tracks.overlay.length - getHost(out.scenes).tracks.overlay.length];
		};
		expect(layers({ start: 7, duration: 1 })).toEqual([0, 0]);
		// Free in the layer below, but what is on top would cover it there.
		expect(layers({ start: 6, duration: 2 })).toEqual([0, 1]);
	});

	test.each([
		[{ template: "lower-third" }, 'no template "lower-third"; there are margin-name, margin-place, '],
		[{ fields: { name: "Budi" } }, 'no field "name" (it has title, subtitle, accent, paper)'],
		[{ fields: { accent: "reddish" } }, 'field "accent" cannot be "reddish"'],
		[{ fields: "Budi" }, "fields is an object of values by field id"],
		[{ title: "Budi" }, 'unknown field title (what is filled in goes in fields: {"title": …})'],
		[{ start: undefined }, "start must be 0 or more"],
		[{ duration: 0 }, "duration"],
		[{ track: { name: "Main" }, start: 0 }, "would overlap another clip on"],
	])("refuses %j and changes nothing", (wrong, why) => {
		const before = fixture();
		const out = run(before, { ...GUEST, ...wrong });
		expect(out.results[0].ok).toBe(false);
		expect(out.results[0].error).toContain(why);
		expect(out.scenes.length).toBe(before.length);
	});

	test("a long text goes in, with a word about it", () => {
		const title = "Professor Maria Wijayanti-Kusumaningrum, Head of Research";
		const out = run(fixture(), { ...GUEST, fields: { title, subtitle: "" } });
		expect(out.results[0]).toMatchObject({ ok: true, warnings: [`title is ${title.length} characters, about 30 fit at full size: it will wrap or shrink`] });
		expect(filled(out.scenes).title).toBe(title);
	});

	test("one that runs out of the frame even at its smallest is said with how long it can be, which is less in a narrow frame", () => {
		const TALL = { canvas: { width: 1080, height: 1920 } };
		const warned = (length: number, more = {}) => run(fixture(), { ...GUEST, fields: { title: "x".repeat(length), subtitle: "" } }, more).results[0].warnings;
		expect(warned(61)).toEqual(["title is 61 characters, too long: it gets very small or runs out of the frame; keep it under about 60, or 30 for full size"]);
		expect([warned(30), warned(22, TALL)]).toEqual([undefined, undefined]);
		expect(warned(23, TALL)).toEqual(["title is 23 characters, about 22 fit at full size: it will wrap or shrink"]);
		expect(warned(61, TALL)).toEqual(["title is 61 characters, too long: it gets very small or runs out of the frame; keep it under about 44, or 22 for full size"]);
		const later = run(placed(), { op: "set", match: MATCH, fields: { title: "x".repeat(80) } }).results[0];
		expect(later.warnings).toEqual(["title is 80 characters, too long: it gets very small or runs out of the frame; keep it under about 60, or 30 for full size"]);
	});

	test("a text that was not filled in is said, as the design's own would be in the video", () => {
		const left = run(fixture(), { ...GUEST, template: "ticket-follow", fields: { title: "Follow" } });
		expect(left.results[0].warnings).toEqual(['subtitle (Account) is not filled in: the video shows "@yourname"; give it a text, or "" to leave it out']);
		expect(run(fixture(), { ...GUEST, template: "ticket-follow", fields: { title: "Follow", subtitle: "" } }).results[0].warnings).toBeUndefined();
	});
});

describe("changing a template with set", () => {
	test("fills in fields, and makes it longer in the middle", () => {
		const out = run(placed(), { op: "set", match: MATCH, duration: 9, fields: { subtitle: "Head chef", accent: "#FFE14D" } });
		expect(out.results[0]).toMatchObject({ ok: true, element: { agentId: "guest" } });
		expect(clipOf(out.scenes)).toMatchObject({ duration: t(9), trimEnd: 0, sourceDuration: t(9) });
		expect(filled(out.scenes)).toMatchObject({ title: "Budi Santoso", subtitle: "Head chef", accent: "#FFE14D" });
		const subtitle = all(contentOf(out.scenes)).find(({ agentId }) => agentId === "guest.subtitle")!;
		expect(subtitle.params.color).toBe("#111111");
		expect(getChannelKeys(subtitle).map((time) => Math.round((time / TICKS_PER_SECOND) * 100) / 100)).toEqual([0, 0.3, 0.7, 8.6, 8.85]);
	});

	test("with keep it can get longer too, and shorter keeps the start and the end", () => {
		for (const [duration, more] of [[9, {}], [2, {}], [9, { trimStart: 0 }], [2, { trimStart: 0, onConflict: "refuse" }]] as const) {
			const out = run(placed(), { op: "set", match: MATCH, duration, onConflict: "keep", ...more });
			expect(out.results[0]).toMatchObject({ ok: true });
			expect(clipOf(out.scenes)).toMatchObject({ duration: t(duration), trimEnd: 0 });
			expect(calculateTotalDuration({ tracks: contentOf(out.scenes).tracks })).toBe(t(duration));
		}
	});

	test("a trim, and a template that was cut, are trimmed as any clip", () => {
		const trimmed = run(placed(), { op: "set", match: MATCH, trimStart: 1, duration: 2 });
		expect(clipOf(trimmed.scenes)).toMatchObject({ trimStart: t(1), duration: t(2), trimEnd: t(1) });
		expect(calculateTotalDuration({ tracks: contentOf(trimmed.scenes).tracks })).toBe(t(4));
		const again = run(trimmed.scenes, { op: "set", match: MATCH, duration: 1 });
		expect(calculateTotalDuration({ tracks: contentOf(again.scenes).tracks })).toBe(t(4));
	});

	test.each([
		[{ match: MATCH, fields: { role: "Chef" } }, 'set: no field "role" (it has title, subtitle, accent, paper) (guest)'],
		[{ match: MATCH, params: { title: "Budi" } }, 'set: title is filled in with fields: {"title": …} (guest)'],
		[{ match: { agentId: "title" }, fields: { title: "Budi" } }, "set: fields are for templates"],
	])("refuses %j", (op, why) => {
		const out = run(run(placed(), { op: "add", track: { name: "Text" }, element: { agent_id: "title", name: "Title", text: "Hi", start: 0, duration: 1 } }).scenes, { op: "set", ...op });
		expect(out.results[0].ok).toBe(false);
		expect(out.results[0].error).toContain(why);
	});

	test("what the person filled in since is refused as stale, or kept, or taken back", () => {
		const before = placed();
		const base = fieldsMapOf(before);
		const now = typed(before, { title: "Budi S." });
		const op = { op: "set", match: MATCH, fields: { title: "Mr Santoso", subtitle: "Head chef" } };
		const stale = run(now, op, { base });
		expect(stale.results[0]).toMatchObject({ ok: false, stale: true, fields: ["fields.title"], current: { "fields.title": "Budi S." } });
		expect(filled(stale.scenes)).toMatchObject({ title: "Budi S.", subtitle: "Chef" });
		const kept = run(now, op, { base, onConflict: "keep" });
		expect(kept.results[0]).toMatchObject({ ok: true, kept: ["fields.title"] });
		expect(filled(kept.scenes)).toMatchObject({ title: "Budi S.", subtitle: "Head chef" });
		// Also in a later draft, based on a snapshot that has the person's text.
		expect(run(now, op, { base: fieldsMapOf(now), onConflict: "keep" }).results[0].kept).toEqual(["fields.title"]);
		const taken = run(now, [{ ...op, take: ["fields.title"] }, { ...op, fields: { title: "Budi Santoso" } }], { base, onConflict: "keep" });
		expect(taken.results.map(({ ok, kept: theirs }) => [ok, theirs])).toEqual([[true, undefined], [true, undefined]]);
		expect(filled(taken.scenes)).toMatchObject({ title: "Budi Santoso", subtitle: "Head chef" });
		expect(all(contentOf(taken.scenes)).some(({ humanFields }) => humanFields?.length)).toBe(false);
		// Taken back as it is: the next draft can change it.
		const same = run(now, { ...op, fields: { title: "Budi S." }, take: ["fields.title"] }, { base, onConflict: "keep" });
		expect(run(same.scenes, op, { onConflict: "keep" }).results[0]).toMatchObject({ ok: true });
		expect(filled(run(same.scenes, op, { onConflict: "keep" }).scenes).title).toBe("Mr Santoso");
	});

	test("the same value again changes nothing and is not stale", () => {
		const before = placed();
		const now = typed(before, { title: "Budi S." });
		const out = run(now, { op: "set", match: MATCH, fields: { title: "Budi S." } }, { base: fieldsMapOf(before) });
		expect(out.results[0]).toMatchObject({ ok: true });
		expect(contentOf(out.scenes)).toBe(contentOf(now));
	});
});

test("the snapshot has the design and its fields as set takes them", () => {
	const scenes = placed();
	const { compounds } = buildSceneSnapshot({ scenes, rootSceneId: "main", mediaName: new Map() });
	const entry = compounds.find(({ sceneId }) => sceneId === contentOf(scenes).id)!;
	expect(entry).toMatchObject({ template: { id: "margin-name", fields: { title: "Budi Santoso", subtitle: "Chef", accent: "#C81D34", paper: "#F2F3EF" } } });
	expect(compounds.filter((other) => other !== entry).some((other) => "template" in other)).toBe(false);
	expect(run(scenes, { op: "set", match: MATCH, fields: (entry as { template?: { fields: object } }).template!.fields }).results[0].ok).toBe(true);
});

test("the list says in few tokens what each design is for and what fits", () => {
	const { templates } = listTemplates();
	expect(templates.map(({ id }) => id)).toEqual(BUILT_IN_TEMPLATES.map(({ id }) => id));
	expect(templates[0]).toEqual({
		id: "margin-name", group: "names", about: "A person's name and role, when they first appear", len: 5, min: 1.3,
		fields: { title: "text 30: Name", subtitle: "text 48: Role", accent: "color: Accent", paper: "color: Plate" },
	});
	// About 4 characters per token: 80 tokens each.
	for (const template of templates) expect(JSON.stringify(template).length).toBeLessThan(330);
	expect(listTemplates("titles").templates.map(({ id }) => id)).toEqual(["margin-title", "ticket-chapter", "slab-hook", "slab-title"]);
	expect(() => listTemplates("intros")).toThrow("group is one of names, titles, cards");
});

describe("a template of the person's own", () => {
	const { scene } = buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: { width: 1920, height: 1080 }, locale: "en", values: { title: "Rani Utami", subtitle: "Host" } });
	const own: OwnTemplate = {
		hash: "abc",
		file: toTemplateFile({
			content: scene, id: "my-host", name: "My host", group: "names", about: "Each guest", frame: { width: 1920, height: 1080 }, timing: { in: 0.7, out: 0.4 },
			fields: fieldChoices(scene).filter(({ id }) => id === "title" || id === "subtitle").map(({ id, set }) => ({ id, name: id === "title" ? "Who" : "Role", set, ...(id === "title" && { fits: 20 }) })),
		}),
	};
	const MINE = { ...GUEST, template: "my-host" };
	const templateOf = (id: string) => (id === "my-host" ? own : id === "broken" ? "template broken cannot be used: larger than 8 MB" : undefined);

	test("is placed and changed like any other, its clips named after the agent's", () => {
		const out = run(fixture(), { ...MINE, fields: { title: "Budi Santoso" } }, { templateOf });
		expect(out.results[0]).toMatchObject({ ok: true, agentId: "guest", track: "Templates", warnings: ['subtitle (Role) is not filled in: the video shows "Host"; give it a text, or "" to leave it out'] });
		expect(clipOf(out.scenes)).toMatchObject({ name: "My host", startTime: t(2), duration: t(4), trimEnd: 0 });
		expect(contentOf(out.scenes).template).toMatchObject({ from: { id: "my-host", hash: "abc" }, name: "My host" });
		expect(filled(out.scenes)).toEqual({ title: "Budi Santoso", subtitle: "Host" });
		const inside = all(contentOf(out.scenes)).map(({ agentId }) => agentId);
		expect(inside.every((id) => id?.startsWith("guest."))).toBe(true);
		expect(new Set(inside).size).toBe(inside.length);
		const later = run(out.scenes, { op: "set", match: MATCH, duration: 9, fields: { subtitle: "Chef" } });
		expect(later.results[0]).toMatchObject({ ok: true });
		expect(clipOf(later.scenes)).toMatchObject({ duration: t(9), sourceDuration: t(9) });
		expect(filled(later.scenes).subtitle).toBe("Chef");
		// Two of one design are apart.
		const two = run(out.scenes, { ...MINE, agent_id: "second", start: 8, fields: { title: "Sari", subtitle: "" } }, { templateOf });
		expect([filled(two.scenes).title, filled(two.scenes, "second").title, two.results[0].warnings]).toEqual(["Budi Santoso", "Sari", undefined]);
	});

	test.each([
		[{ template: "broken" }, "template broken cannot be used: larger than 8 MB"],
		[{ template: "gone" }, "slab-end and the person's own (list_templates)"],
		[{ fields: { accent: "#ffffff" } }, 'no field "accent" (it has title, subtitle)'],
		[{ fields: undefined, title: "Budi" }, 'unknown field title (what is filled in goes in fields: {"title": …})'],
	])("refuses %j", (wrong, why) => {
		const out = run(fixture(), { ...MINE, ...wrong }, { templateOf });
		expect(out.results[0].ok).toBe(false);
		expect(out.results[0].error).toContain(why);
	});

	test("update makes it again from the newest version, with what was filled in; nothing the person changed inside is undone", () => {
		const newer = { hash: "def", file: JSON.parse(JSON.stringify(own.file).replace("Host", "Guest").replace("Rani Utami", "Full name")) as OwnTemplate["file"] };
		const now = { templateOf: (id: string) => (id === "my-host" ? newer : undefined) };
		const first = run(fixture(), { ...MINE, fields: { title: "Budi Santoso" } }, { templateOf }).scenes;
		const update = (scenes: TScene[], more: object = {}, with_: object = now) => run(scenes, { op: "set", match: MATCH, template: "update", ...more }, with_);
		const out = update(first);
		expect([out.results[0].ok, filled(out.scenes), contentOf(out.scenes).template?.from?.hash]).toEqual([true, { title: "Budi Santoso", subtitle: "Guest" }, "def"]);
		expect(all(contentOf(out.scenes)).map(({ agentId }) => agentId).sort()).toEqual(all(contentOf(first)).map(({ agentId }) => agentId).sort());
		// Given in the op, though the design says it too: it stays.
		expect(filled(update(run(fixture(), { ...MINE, fields: { title: "Rani Utami" } }, { templateOf }).scenes).scenes)).toEqual({ title: "Rani Utami", subtitle: "Guest" });
		// In the same op it can be filled in and get another length.
		const also = update(first, { duration: 8, fields: { subtitle: "Chef" } });
		expect([filled(also.scenes), clipOf(also.scenes).duration, calculateTotalDuration({ tracks: contentOf(also.scenes).tracks })]).toEqual([{ title: "Budi Santoso", subtitle: "Chef" }, t(8), t(8)]);
		expect(update(out.scenes).results[0].warnings).toEqual(["guest has the newest version of my-host already"]);
		// Typed by the person: it stays, and stays theirs.
		const theirs = update(typed(first, { title: "Rani" }));
		expect([filled(theirs.scenes).title, all(contentOf(theirs.scenes)).find(({ agentId }) => agentId === "guest.title")!.humanFields]).toEqual(["Rani", ["params.content"]]);
		const moved = first.map((scene) => (scene.id === contentOf(first).id ? { ...scene, tracks: recordHumanTrackEdit(scene.tracks, mapClips(scene.tracks, (clip) => (clip.agentId === "guest.title" ? { ...clip, params: { ...clip.params, "transform.positionX": 5 } } : clip))) } : scene));
		expect(update(moved).results[0].error).toContain("the person changed params.transform.positionX of guest.title inside guest, which an update would undo");
		expect(update(first, {}, { templateOf: () => undefined }).results[0].error).toContain("there is no template any more that guest could be updated from");
		expect(update(first, { template: "newest" }).results[0].error).toContain('template is "fit" or "update" (guest)');
		expect(run(fixture(), { op: "set", match: { agentId: all(getHost(fixture()))[0].agentId ?? "x", id: all(getHost(fixture()))[0].id }, template: "fit" }).results[0].error).toContain("template is for templates");
	});

	test("what the person typed since the snapshot is not written over in the draft that updates it", () => {
		const newer = { ...own, hash: "def" };
		const before = run(fixture(), { ...MINE, fields: { title: "Budi Santoso" } }, { templateOf }).scenes;
		const now = typed(before, { title: "Rani" });
		const more = { base: fieldsMapOf(before), templateOf: () => newer };
		const update = { op: "set", match: MATCH, template: "update" };
		expect(run(now, { ...update, fields: { title: "Sari" } }, more).results[0].error).toContain("stale: the user changed fields.title after basedOn");
		const later = run(now, [update, { op: "set", match: { agentId: "guest.title" }, params: { content: "Sari" } }, { op: "set", match: MATCH, fields: { title: "Sari", subtitle: "Chef" } }], more);
		expect(later.results.map(({ ok }) => ok)).toEqual([true, false, false]);
		const kept = run(now, { ...update, fields: { title: "Sari", subtitle: "Chef" } }, { ...more, onConflict: "keep" });
		expect([kept.results[0].kept, filled(kept.scenes)]).toEqual([["fields.title"], { title: "Rani", subtitle: "Chef" }]);
		// The clips both versions have are the same clips still.
		expect(all(contentOf(kept.scenes)).map(({ id }) => id)).toEqual(all(contentOf(now)).map(({ id }) => id));
	});

	test("an update does not bring back what was deleted inside, nor take out what the person added, and neither it nor fit goes past a lock", () => {
		const first = run(fixture(), MINE, { templateOf }).scenes;
		const inside = (change: (tracks: TScene["tracks"]) => TScene["tracks"]) => first.map((scene) => (scene.id === contentOf(first).id ? { ...scene, tracks: change(scene.tracks) } : scene));
		const set = (scenes: TScene[], template: string, more: object = {}) => run(scenes, { op: "set", match: MATCH, template }, { templateOf: () => ({ ...own, hash: "def" }), ...more }).results[0].error;
		const only = (keep: (clip: TimelineElement) => boolean) => inside(({ overlay, ...tracks }) => ({ ...tracks, overlay: overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).filter(keep) }) as typeof track) }));
		const without = only(({ agentId }) => agentId !== "guest.title");
		const why = "a clip was deleted inside guest, which an update would undo";
		// The title is a field: that it is gone shows without a snapshot.
		expect(set(without, "update")).toContain(why);
		const noField = without.map((scene) => (scene.template ? { ...scene, template: { ...scene.template, fields: [] } } : scene));
		expect([set(noField, "update"), set(noField, "update", { base: fieldsMapOf(first), now: undefined })]).toEqual([undefined, expect.stringContaining(why)]);
		const added = inside(({ overlay: [top, ...rest], ...tracks }) => ({ ...tracks, overlay: [{ ...top, elements: [...top.elements, { ...top.elements[0], id: "new", name: "Extra", agentId: undefined }] } as typeof top, ...rest] }));
		expect(set(added, "update")).toContain("the person added Extra inside guest, which an update would undo");
		const locked = inside((tracks) => mapClips(tracks, (clip) => (clip.agentId === "guest.title" ? { ...clip, locked: true } : clip)));
		expect([set(locked, "update"), set(locked, "fit")]).toEqual([expect.stringContaining("locked: guest.title"), expect.stringContaining("locked: guest.title")]);
	});

	test("fit lays it out for the frame of the timeline, with what it has", () => {
		const tall = { canvas: { width: 1080, height: 1920 } };
		const out = run(placed(), { op: "set", match: MATCH, template: "fit" }, tall);
		const direct = run(fixture(), GUEST, tall).scenes;
		expect([out.results[0].ok, contentOf(out.scenes).template?.frame, filled(out.scenes).title]).toEqual([true, tall.canvas, "Budi Santoso"]);
		const places = (scenes: TScene[]) => all(contentOf(scenes)).map(({ params }) => Math.round(Number(params["transform.positionY"] ?? 0)));
		expect(places(out.scenes)).not.toEqual(places(placed()));
		expect(places(direct).length).toBe(places(out.scenes).length);
	});

	test("is read once for a draft, and only when an op names it", async () => {
		const asked: string[] = [];
		const ops = [MINE, { ...MINE, start: 9 }, GUEST, { ...GUEST, template: "bad" }, { ...GUEST, template: "gone" }, { op: "delete", match: MATCH }, { op: "template" }];
		const placedOwn = run(fixture(), { ...MINE, agent_id: "own" }, { templateOf }).scenes;
		const find = await ownTemplatesForDraft(ops as never, { scenes: fixture(), rootSceneId: "main" }, async (id) => {
			asked.push(id);
			if (id === "bad") throw new Error("not a file");
			return id === "my-host" ? own : null;
		});
		expect(asked).toEqual(["my-host", "bad", "gone"]);
		expect([find("my-host"), find("bad"), find("gone"), find("margin-name")]).toEqual([own, "template bad cannot be used: not a file", undefined, undefined]);
		asked.length = 0;
		const updates = [{ op: "set", match: { agentId: "own" }, template: "fit" }, { op: "set", match: { agentId: "none" }, template: "update" }, { op: "set", match: { agentId: "own" }, template: "update" }];
		await ownTemplatesForDraft(updates as never, { scenes: placedOwn, rootSceneId: "main" }, async (id) => { asked.push(id); return own; });
		expect(asked).toEqual(["my-host"]);
	});

	test("comes first in the list, under its kind and under own, with the files that cannot be read", () => {
		const head = { id: "my-host", name: "My host", group: "names" as const, about: "Each guest", frame: own.file.frame, duration: 5, in: 0.7, out: 0.4, fonts: [], hash: "abc", fields: [{ id: "title", name: "Who", kind: "text" as const, fits: 20 }] };
		const given = { templates: [head], problems: [{ file: "x.bopcut-template.json", problem: "larger than 8 MB" }] };
		const ids = (group?: string) => listTemplates(group, given).templates.map(({ id }) => id);
		expect(listTemplates("own", given)).toEqual({
			templates: [{ id: "my-host", own: true, name: "My host", group: "names", about: "Each guest", len: 5, min: 1.3, fields: { title: "text 20: Who" } }],
			problems: given.problems,
		} as never);
		expect([ids()[0], ids("names"), ids("titles")]).toEqual(["my-host", ["my-host", "margin-name", "margin-place", "ticket-name", "slab-name"], ["margin-title", "ticket-chapter", "slab-hook", "slab-title"]]);
		expect(listTemplates("names", given)).not.toHaveProperty("problems");
		expect(listTemplates()).not.toHaveProperty("problems");
	});
});
