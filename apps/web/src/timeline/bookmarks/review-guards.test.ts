import { expect, test } from "bun:test";
import type { Bookmark } from "@/timeline";
import type { MediaTime } from "@/wasm";
import { awaitingAnswer, resolvedToggle } from "./review";
import { toggleBookmarkInArray } from "./utils";

const at = (ticks: number) => ticks as MediaTime;
const note = (extra: Partial<Bookmark>): Bookmark => ({ id: "n", time: at(1000), note: "x", author: "agent", resolved: false, ...extra });

test("a note waiting for the person's answer or the agent's undo is not toggled away with the bookmark key", () => {
	for (const waiting of [note({ review: "open" }), note({ review: "rejected" })]) {
		expect(awaitingAnswer(waiting)).toBe(true);
		expect(toggleBookmarkInArray({ bookmarks: [waiting], frameTime: at(1000) })).toEqual([waiting]);
	}
	// Answered or ordinary notes toggle as before.
	for (const done of [note({ review: "kept", resolved: true }), note({ review: "rejected", resolved: true }), note({})]) {
		expect(awaitingAnswer(done)).toBe(false);
		expect(toggleBookmarkInArray({ bookmarks: [done], frameTime: at(1000) })).toEqual([]);
	}
});

test("reopening a rejected note the agent already undid makes it an ordinary note, not a new rejection", () => {
	expect(resolvedToggle(note({ review: "rejected", resolved: true }))).toEqual({ resolved: false, review: undefined });
	expect(resolvedToggle(note({ resolved: true }))).toEqual({ resolved: false });
	expect(resolvedToggle(note({ resolved: false }))).toEqual({ resolved: true });
	expect(resolvedToggle(note({ review: "kept", resolved: true }))).toEqual({ resolved: false });
});
