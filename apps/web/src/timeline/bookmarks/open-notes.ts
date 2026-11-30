import type { Bookmark } from "@/timeline/types";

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
