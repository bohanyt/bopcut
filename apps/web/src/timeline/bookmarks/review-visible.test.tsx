import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Bookmark, SceneTracks, TScene, TextElement } from "@/timeline";
import { reviewCounts, reviewHeldIds } from "@/timeline/bookmarks/review";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { ReviewHeldMark } = await import("@/timeline/components/timeline-element");
const { createTranslator } = await import("@/i18n/translate");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const caption = (id: string, start: number) =>
	({ id, type: "text", name: id, startTime: T(start), duration: T(2), trimStart: T(0), trimEnd: T(0), params: { content: id } }) as unknown as TextElement;
const timeline = (bookmarks: Bookmark[]): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks, createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		overlay: [{ id: "t-text", name: "Captions", type: "text", hidden: false, elements: [caption("a", 0), caption("b", 2), caption("c", 4)] }], audio: [] } as unknown as SceneTracks,
} as TScene];
const note = (extra: Partial<Bookmark>) => ({ id: "n1", time: T(2), note: "b in red?", author: "agent", review: "open", resolved: false, ...extra }) as Bookmark;

const scene = (id: string, elements: unknown[], bookmarks: Bookmark[] = []) => ({
	id, name: id, isMain: id === "main", bookmarks, createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: `${id}-main`, name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		overlay: [{ id: `${id}-text`, name: "Clips", type: "text", hidden: false, elements }], audio: [] } as unknown as SceneTracks,
}) as TScene;
const compound = (id: string, sceneId: string) => ({ id, type: "compound", name: id, sceneId, startTime: T(0), duration: T(2), trimStart: T(0), trimEnd: T(0) });
const ids = (set: ReadonlySet<string>) => [...set].sort();

test("the clips an open review holds are worked out once per change of the scenes (#1425)", () => {
	const scenes = timeline([note({ elementIds: ["b"] })]);
	const held = reviewHeldIds(scenes);
	expect(ids(held.clips)).toEqual(["b"]);
	expect(ids(held.compounds)).toEqual([]);
	// Asked again by every clip: the same sets, not a new pass over the notes.
	expect(reviewHeldIds(scenes)).toBe(held);
	// A span without named clips holds the clips across it; answered, rejected or plain notes hold nothing.
	expect(ids(reviewHeldIds(timeline([note({ duration: T(3) })])).clips)).toEqual(["b", "c"]);
	expect(ids(reviewHeldIds(timeline([note({ elementIds: ["b"], review: "kept", resolved: true })])).clips)).toEqual([]);
	expect(ids(reviewHeldIds(timeline([note({ elementIds: ["b"], review: "rejected" })])).clips)).toEqual([]);
	expect(ids(reviewHeldIds(timeline([note({ elementIds: ["b"], review: undefined })])).clips)).toEqual([]);
	// Keep makes new scenes: the clip is free again.
	const kept = scenes.map((each) => ({ ...each, bookmarks: each.bookmarks.map((bookmark) => ({ ...bookmark, review: "kept" as const, resolved: true })) }));
	expect(ids(reviewHeldIds(kept).clips)).toEqual([]);
});

test("a compound clip is marked when a clip inside it, at any depth, is held (#1425)", () => {
	const scenes = [
		scene("main", [compound("outer", "inner"), caption("free", 2)], [note({ elementIds: ["deep-clip"] })]),
		scene("inner", [compound("nested", "deep"), compound("empty", "none"), caption("inner-clip", 2)]),
		scene("deep", [caption("deep-clip", 0)]),
		scene("none", [caption("other", 0)]),
	];
	const held = reviewHeldIds(scenes);
	expect(ids(held.clips)).toEqual(["deep-clip"]);
	expect(ids(held.compounds)).toEqual(["nested", "outer"]);
	// A compound that loops back to itself does not hang, and holds nothing more.
	const loop = [scene("main", [compound("self", "main"), caption("a", 2)], [note({ elementIds: ["a"] })])];
	expect(ids(reviewHeldIds(loop).compounds)).toEqual(["self"]);
});

test("the notes button counts reviews apart from the other open notes (#1425)", () => {
	expect(reviewCounts([note({}), note({ id: "n2" }), note({ id: "n3", review: undefined }), note({ id: "n4", review: "rejected" })])).toEqual({ review: 2, others: 2 });
	expect(reviewCounts([])).toEqual({ review: 0, others: 0 });
	const en = createTranslator("en");
	expect(en("notes.reviewCount", { review: 2, count: 3 })).toBe("Notes: 2 need review, 3 other open");
	expect(en("notes.reviewOnly", { review: 2 })).toBe("Notes: 2 need review");
	const id = createTranslator("id");
	expect(id("notes.reviewCount", { review: 2, count: 3 })).toBe("Catatan: 2 perlu dicek, 3 lainnya terbuka");
	expect(id("timeline.heldForReview")).toContain("Terima atau Tolak");
	expect(id("timeline.heldForReview")).not.toContain("agent ");
	expect(id("timeline.heldForReviewInside")).toContain("Terima atau Tolak");
});

test("a held clip gets a dashed outline on its body and says why; the ruler and the notes button show what needs an answer (#1425)", async () => {
	const mark = renderToStaticMarkup(<ReviewHeldMark height={40} />);
	expect(mark).toContain("data-review-held");
	expect(mark).toContain("border-dashed");
	expect(mark).toContain("pointer-events-none");
	expect(mark).toContain('aria-hidden="true"');
	// Inside the selection ring, with dark lines so it shows on light clip colours.
	expect(mark).toContain("left:1.5px;right:1.5px");
	expect(mark).toContain("inset_0_0_0_1px");
	expect(mark).not.toContain("opacity-50");
	expect(renderToStaticMarkup(<ReviewHeldMark height={40} dimmed />)).toContain("opacity-50");
	const read = async (path: string) => (await Bun.file(new URL(path, import.meta.url)).text()).replace(/\r\n/g, "\n");
	const clip = await read("../components/timeline-element.tsx");
	expect(clip).toContain("const held = useReviewHeld(element.id);");
	expect(clip).toContain("{held ? <ReviewHeldMark height={baseTrackHeight} dimmed={isClipDimmed({ element: displayElement, track, isDropTarget })} /> : null}");
	expect(clip).toContain('held ? t(held === "clip" ? "timeline.heldForReview" : "timeline.heldForReviewInside") : undefined');
	expect(clip).toContain('return clips.has(elementId) ? "clip" : compounds.has(elementId) ? "inside" : null;');
	const ruler = await read("./components/bookmarks.tsx");
	expect(ruler).toContain("data-needs-answer={awaitingReview(bookmark) || undefined}");
	expect(ruler).toContain('${awaitingReview(bookmark) ? `, ${t("review.needs")}` : ""}');
	// The dot sits inside the 16px ruler row (top-0), not above it where the row clips it.
	expect(ruler).toContain('className="absolute top-0 size-1.5 rounded-full bg-amber-400');
	const toolbar = await read("../components/timeline-toolbar.tsx");
	expect(toolbar).toContain("const { review, others } = reviewCounts(notes);");
	expect(toolbar).toContain('tooltip={review ? (others ? t("notes.reviewCount", { review, count: others }) : t("notes.reviewOnly", { review })) : open');
	expect(toolbar).toContain('badge={review || open}\n\t\t\t\tbadgeTone={review ? "attention" : undefined}');
});
