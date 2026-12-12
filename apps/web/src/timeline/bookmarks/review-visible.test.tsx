import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Bookmark, SceneTracks, TScene, TextElement } from "@/timeline";
import { reviewHeldIds } from "@/timeline/bookmarks/review";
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

test("the clips an open review holds are worked out once per change of the scenes (#1425)", () => {
	const scenes = timeline([note({ elementIds: ["b"] })]);
	const held = reviewHeldIds(scenes);
	expect([...held]).toEqual(["b"]);
	// Asked again by every clip: the same set, not a new pass over the notes.
	expect(reviewHeldIds(scenes)).toBe(held);
	// A span without named clips holds the clips across it; answered or plain notes hold nothing.
	expect([...reviewHeldIds(timeline([note({ duration: T(3) })]))]).toEqual(["b", "c"]);
	expect([...reviewHeldIds(timeline([note({ elementIds: ["b"], review: "kept", resolved: true })]))]).toEqual([]);
	expect([...reviewHeldIds(timeline([note({ elementIds: ["b"], review: undefined })]))]).toEqual([]);
});

test("a held clip gets a dashed outline and says why; the ruler and the notes button show what needs an answer (#1425)", async () => {
	const mark = renderToStaticMarkup(<ReviewHeldMark height={40} />);
	expect(mark).toContain("data-review-held");
	expect(mark).toContain("border-dashed");
	expect(mark).toContain("pointer-events-none");
	expect(mark).toContain('aria-hidden="true"');
	const read = async (path: string) => (await Bun.file(new URL(path, import.meta.url)).text()).replace(/\r\n/g, "\n");
	const clip = await read("../components/timeline-element.tsx");
	expect(clip).toContain("const held = useReviewHeld(element.id);");
	expect(clip).toContain("{held ? <ReviewHeldMark height={baseTrackHeight} /> : null}");
	expect(clip).toContain('held ? t("timeline.heldForReview") : undefined');
	const ruler = await read("./components/bookmarks.tsx");
	expect(ruler).toContain("data-needs-answer={awaitingReview(bookmark) || undefined}");
	expect(ruler).toContain('${awaitingReview(bookmark) ? `, ${t("review.needs")}` : ""}');
	const toolbar = await read("../components/timeline-toolbar.tsx");
	expect(toolbar).toContain("const review = notes.filter(awaitingReview).length;");
	expect(toolbar).toContain('badge={review || open}\n\t\t\t\tbadgeTone={review ? "attention" : undefined}');
	expect(createTranslator("en")("notes.reviewCount", { review: 2, count: 5 })).toBe("Notes: 2 need your answer, 5 open");
	expect(createTranslator("id")("timeline.heldForReview")).toContain("Terima atau Tolak");
});
