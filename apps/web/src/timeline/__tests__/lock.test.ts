import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("@/agent/draft");
const { buildSceneSnapshot } = await import("@/agent/snapshot");
const { isLockedElement, lockedElementIds, lockedRefs } = await import("@/timeline/lock");
const { buildResizeMembers } = await import("@/timeline/controllers/resize-controller");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const el = (id: string, type: string, start: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, agentId: id, type, name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10), sourceDuration: T(duration + 10), params: {}, ...extra }) as unknown as TimelineElement;
const tracks = ({ evidenceLocked = false, cardLocked = false } = {}): SceneTracks => ({
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [el("A", "video", 0, 4), el("B", "video", 4, 4)] },
	overlay: [
		{ id: "t-evidence", name: "Evidence", type: "text", hidden: false, ...(evidenceLocked && { locked: true }), elements: [el("E", "text", 1, 2)] },
		{ id: "t-cards", name: "Cards", type: "text", hidden: false, elements: [el("C", "text", 5, 2, cardLocked ? { locked: true } : {})] },
	],
	audio: [],
}) as unknown as SceneTracks;
const scenes = (options?: Parameters<typeof tracks>[0]): TScene[] => [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks: tracks(options) } as unknown as TScene];
const run = (ops: unknown[], options?: Parameters<typeof tracks>[0], extra: Record<string, unknown> = {}) =>
	computeAgentDraft({ scenes: scenes(options), rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, ...extra });

describe("locked clips", () => {
	test("a clip is locked by itself or by its track", () => {
		expect(isLockedElement({ locked: true }, {})).toBe(true);
		expect(isLockedElement({}, { locked: true })).toBe(true);
		expect(isLockedElement({}, {})).toBe(false);
		expect([...lockedElementIds(tracks({ evidenceLocked: true, cardLocked: true }))].sort()).toEqual(["C", "E"]);
		expect(lockedRefs(tracks({ cardLocked: true }), [{ trackId: "t-cards", elementId: "C" }, { trackId: "t-main", elementId: "A" }])).toEqual([{ trackId: "t-cards", elementId: "C" }]);
	});

	test("drafts refuse to change, delete or add to locked clips and tracks; the other ops still apply", () => {
		const out = run([
			{ op: "set", match: { agentId: "C" }, params: { content: "changed" } },
			{ op: "delete", match: { agentId: "E" } },
			{ op: "add", track: { name: "Evidence" }, element: { type: "text", name: "new", start: 6, duration: 1, params: { content: "x" } } },
			{ op: "set", match: { agentId: "A" }, start: 0, duration: 3 },
		], { evidenceLocked: true, cardLocked: true });
		expect(out.results.map((result: { ok: boolean }) => result.ok)).toEqual([false, false, false, true]);
		for (const result of out.results.slice(0, 3)) expect(String((result as { error?: string }).error)).toStartWith("locked:");
		const after = out.scenes[0].tracks;
		expect(after.overlay[1].elements[0].params).toEqual({});
		expect(after.overlay[0].elements.map(({ id }) => id)).toEqual(["E"]);
		expect(s(after.main.elements[0].duration)).toBe(3);
	});

	test("a cut may move a locked clip up, but never cut it away or trim it", () => {
		const moved = run([{ op: "cut", start: 4, end: 4.5 }], { cardLocked: true });
		expect(moved.results[0]).toMatchObject({ ok: true, lockedShifted: 1 });
		expect(s(moved.scenes[0].tracks.overlay[1].elements[0].startTime)).toBe(4.5);
		const trimmed = run([{ op: "cut", start: 5.5, end: 6 }], { cardLocked: true });
		expect(trimmed.results[0]).toMatchObject({ ok: false });
		expect(String(trimmed.results[0].error)).toStartWith("locked:");
		expect(s(trimmed.scenes[0].tracks.overlay[1].elements[0].duration)).toBe(2);
	});

	test("the snapshot says which clips and tracks are locked", () => {
		const snapshot = buildSceneSnapshot({ scenes: scenes({ evidenceLocked: true, cardLocked: true }), rootSceneId: "main", mediaName: new Map() }) as unknown as {
			tracks: { name: string; locked?: boolean; elements: { id: string; locked?: boolean }[] }[];
		};
		const byName = Object.fromEntries(snapshot.tracks.map((track) => [track.name, track]));
		expect(byName.Evidence.locked).toBe(true);
		expect(byName.Cards.locked).toBeUndefined();
		expect(byName.Cards.elements[0].locked).toBe(true);
		expect(byName.Main.elements[0].locked).toBeUndefined();
	});

	test("the editor shows the lock and keeps locked clips from drags, trims, splits and deletes", async () => {
		const header = await Bun.file(new URL("../components/index.tsx", import.meta.url)).text();
		expect(header).toContain("editor.timeline.toggleTrackLock({ trackId: track.id })");
		const clip = await Bun.file(new URL("../components/timeline-element.tsx", import.meta.url)).text();
		const menu = await Bun.file(new URL("../components/clip-menu.tsx", import.meta.url)).text();
		expect(menu).toContain("editor.timeline.setElementsLocked({ elements: clips, locked: !element.locked })");
		expect(clip).toContain("data-locked");
		// The clip gets its track's lock: without it a locked track's clips showed no lock and could be resized.
		const track = await Bun.file(new URL("../components/timeline-track.tsx", import.meta.url)).text();
		expect(track).toContain("...(trackLocked ? { locked: true } : {})");
		const drag = await Bun.file(new URL("../controllers/element-interaction-controller.ts", import.meta.url)).text();
		expect(drag).toContain("lockedRefs(this.deps.scene.getTracks(), moveGroup.members)");
		const resize = await Bun.file(new URL("../hooks/use-timeline-resize.ts", import.meta.url)).text();
		expect(resize).toContain("if (isLockedElement(args.track, args.element))");
		const manager = await Bun.file(new URL("../../core/managers/timeline-manager.ts", import.meta.url)).text();
		// Previewed edits (preview handles, keyframe lanes, property scrubs) skip locked clips too.
		for (const method of ["previewElements", "previewElementUpdates"]) {
			const body = manager.slice(manager.indexOf(`	${method}({`), manager.indexOf(`	${method}({`) + 700);
			expect(body).toContain("this.withoutLockedUpdates(updates)");
		}
		// The properties of a locked clip are shown but not editable, with a way to unlock.
		const properties = await Bun.file(new URL("../../components/editor/panels/properties/index.tsx", import.meta.url)).text();
		expect(properties).toContain("data-locked-properties");
		expect(properties).toContain("<div inert className=\"opacity-60\">");
		for (const method of ["splitElements", "deleteElements", "moveElements"]) {
			const body = manager.slice(manager.indexOf(`\t${method}({`), manager.indexOf(`\t${method}({`) + 900);
			expect(body).toContain("this.withoutLocked(");
		}
	});

	test("a trim of a selection leaves its locked clips out, whether the clip or its track is locked", () => {
		const selection = [{ trackId: "t-main", elementId: "A" }, { trackId: "t-cards", elementId: "C" }, { trackId: "t-evidence", elementId: "E" }];
		const ids = (options: Parameters<typeof tracks>[0]) =>
			buildResizeMembers({ tracks: tracks(options), selectedElements: selection }).map((member) => member.elementId);
		expect(ids({})).toEqual(["A", "C", "E"]);
		expect(ids({ cardLocked: true })).toEqual(["A", "E"]);
		expect(ids({ evidenceLocked: true, cardLocked: true })).toEqual(["A"]);
	});
});
