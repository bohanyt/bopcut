import type { Bookmark } from "@/timeline/types";
import { awaitingUndo } from "./review";

/** Bookmarks with a note, by time: the open ones, or all of them with `resolved`. */
export function noteBookmarks(bookmarks: readonly Bookmark[], { resolved = false } = {}): Bookmark[] {
	return bookmarks
		.filter((bookmark) => bookmark.note?.trim() && (resolved || !bookmark.resolved))
		.sort((a, b) => a.time - b.time);
}

/** The person's own open notes: what a notes prompt hands to the AI app (its own notes are for the person). */
export function openPersonNotes(bookmarks: readonly Bookmark[]): number {
	return noteBookmarks(bookmarks).filter((bookmark) => bookmark.author !== "agent").length;
}

/**
 * What a notes prompt hands to the AI app: the person's open notes, and the agent's reviews the person
 * rejected and the agent has not undone yet (until it does, the edit stays on the timeline).
 */
export function notesToHandOff(bookmarks: readonly Bookmark[]): { open: number; rejected: number } {
	return { open: openPersonNotes(bookmarks), rejected: noteBookmarks(bookmarks).filter(awaitingUndo).length };
}
