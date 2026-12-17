"use client";

// The notes on this scene in one list, for coming back from the AI app: each with its time and the
// latest reply, a jump to it, and resolve; a note the AI staged for review has Play, Keep and Reject, and a rejected
// one whose edit could not be undone here waits for the AI to do it (Keep it after all, no Resolve). Inside a compound clip the notes of the root timeline follow
// under its name, so they stay in reach. Its notes go to the AI app from here too (the Brief's notes prompt).
// Read from the editor's own state (nothing is polled).
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CopyButton, notesPrompt } from "@/agent/components/connect-ai";
import { rejectEdit } from "@/agent/reject-review";
import { DEFAULT_FPS } from "@/fps/defaults";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { formatTime } from "@/retrieval/time";
import type { Bookmark } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { mediaTimeToSeconds, snapSeekMediaTime } from "@/wasm";
import { noteBookmarks, notesToHandOff } from "../open-notes";
import { awaitingReview, awaitingUndo, resolvedToggle } from "../review";
import { auditionNote, KeepAfterAll, ReviewAnswer, reviewLabel } from "./review-answer";

const NO_BOOKMARKS: Bookmark[] = [];

/** The active scene's bookmarks (the same array until they change). */
export function useSceneBookmarks(): readonly Bookmark[] {
	return useEditor((e) => e.scenes.getActiveSceneOrNull()?.bookmarks ?? NO_BOOKMARKS);
}

/** Inside a compound clip, the root timeline's id, name and bookmarks (the same array until they change); outside, none. */
export function useRootBookmarks(): { sceneId: string | null; name: string; bookmarks: readonly Bookmark[] } {
	const sceneId = useEditor((e) => {
		const path = e.scenes.getCompoundPath();
		return path.length > 1 ? path[0].sceneId : null;
	});
	const name = useEditor((e) => (sceneId ? (e.scenes.getCompoundPath()[0]?.name ?? "") : ""));
	const bookmarks = useEditor((e) =>
		sceneId ? (e.scenes.getScenes().find((scene) => scene.id === sceneId)?.bookmarks ?? NO_BOOKMARKS) : NO_BOOKMARKS,
	);
	return { sceneId, name, bookmarks };
}

const resolvedNotes = (bookmarks: readonly Bookmark[]) => bookmarks.filter((bookmark) => bookmark.note?.trim() && bookmark.resolved).length;

/** The list inside the toolbar's Notes popover. */
export function NotesList() {
	const { t } = useI18n();
	const editor = useEditor();
	const bookmarks = useSceneBookmarks();
	const root = useRootBookmarks();
	const [showResolved, setShowResolved] = useState(false);
	const switchId = useId();
	const notes = useMemo(() => noteBookmarks(bookmarks, { resolved: showResolved }), [bookmarks, showResolved]);
	const rootNotes = useMemo(() => noteBookmarks(root.bookmarks, { resolved: showResolved }), [root.bookmarks, showResolved]);
	const resolvedCount = useMemo(() => resolvedNotes(bookmarks) + resolvedNotes(root.bookmarks), [bookmarks, root.bookmarks]);
	// The same notes the Brief's prompt hands over: open ones, and reviews rejected for the AI to undo.
	const handOff = useMemo(() => notesToHandOff([...bookmarks, ...root.bookmarks]), [bookmarks, root.bookmarks]);
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const projectName = useEditor((e) => e.project.getActiveOrNull()?.metadata.name ?? "");

	const jump = (bookmark: Bookmark) => {
		const fps = editor.project.getActiveOrNull()?.settings.fps ?? DEFAULT_FPS;
		editor.playback.seek({ time: snapSeekMediaTime({ time: bookmark.time, duration: editor.timeline.getTotalDuration(), fps }) });
		// A note far along the timeline comes into view.
		editor.playback.revealPlayhead();
	};
	// A note of the root timeline: back there first, then to its time.
	const jumpToRoot = async (bookmark: Bookmark) => {
		if (!root.sceneId) return;
		await editor.scenes.switchToScene({ sceneId: root.sceneId });
		jump(bookmark);
	};

	const update = (bookmark: Bookmark, updates: Partial<Bookmark>, sceneId?: string) =>
		void editor.scenes.updateBookmark({ time: bookmark.time, bookmark, updates, sceneId });
	// A review of the root timeline is played there.
	const play = async (bookmark: Bookmark, sceneId?: string) => {
		if (sceneId) await editor.scenes.switchToScene({ sceneId });
		auditionNote(editor, bookmark);
	};

	const list = ({ items, label, onJump, sceneId }: { items: Bookmark[]; label: string; onJump: (bookmark: Bookmark) => void; sceneId?: string }) => (
		<ul className="-mx-1 flex max-h-80 flex-col gap-1 overflow-y-auto" aria-label={label}>
			{items.map((bookmark) => {
				const reply = bookmark.replies?.at(-1);
				const seconds = mediaTimeToSeconds({ time: bookmark.time });
				const review = reviewLabel(bookmark);
				const body = (
					<button
						type="button"
						className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left"
						aria-label={t("notes.jump", { time: formatTime(seconds) })}
						onClick={() => onJump(bookmark)}
					>
						<span className="text-muted-foreground font-mono text-[11px]">
							{formatTime(seconds)} · {t(bookmark.author === "agent" ? "notes.byAi" : "notes.byYou")}
							{review && <span className={cn("font-sans", review === "review.needs" && "text-amber-700 dark:text-amber-400")} data-review={bookmark.review}> · {t(review)}</span>}
						</span>
						<span className="line-clamp-2 text-xs break-words">{bookmark.note}</span>
						{reply && (
							<span className="text-muted-foreground line-clamp-2 text-[11px] break-words">
								{t(reply.author === "agent" ? "notes.replyAi" : "notes.replyYou", { text: reply.text })}
							</span>
						)}
					</button>
				);
				if (awaitingReview(bookmark)) {
					return (
						<li key={bookmark.id ?? String(bookmark.time)} data-note-time={seconds} className="hover:bg-accent/60 flex flex-col items-stretch gap-1 rounded px-1 py-1.5">
							{body}
							<ReviewAnswer compact bookmark={bookmark} onAnswer={(updates) => update(bookmark, updates, sceneId)} onReject={() => void rejectEdit(editor, bookmark, sceneId)} onPlay={() => void play(bookmark, sceneId)} />
						</li>
					);
				}
				if (awaitingUndo(bookmark)) {
					return (
						<li key={bookmark.id ?? String(bookmark.time)} data-note-time={seconds} className="hover:bg-accent/60 flex items-start gap-2 rounded px-1 py-1.5">
							{body}
							<KeepAfterAll compact bookmark={bookmark} onAnswer={(updates) => update(bookmark, updates, sceneId)} />
						</li>
					);
				}
				return (
					<li key={bookmark.id ?? String(bookmark.time)} data-note-time={seconds} className={cn("hover:bg-accent/60 flex items-start gap-2 rounded px-1 py-1.5", bookmark.resolved && "opacity-60")}>
						{body}
						<Button
							variant="outline"
							size="sm"
							className="h-6 shrink-0 px-2 text-[11px]"
							onClick={() => update(bookmark, resolvedToggle(bookmark), sceneId)}
						>
							{bookmark.resolved ? t("bookmark.reopen") : t("bookmark.resolve")}
						</Button>
					</li>
				);
			})}
		</ul>
	);

	const rootLabel = t("notes.inScene", { name: root.name });
	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2">
				<p className="text-sm font-medium">{t("notes.title")}</p>
				<div className="flex items-center gap-1.5">
					<Switch id={switchId} checked={showResolved} onCheckedChange={setShowResolved} disabled={!resolvedCount} data-notes-resolved />
					<Label htmlFor={switchId} className="text-muted-foreground text-xs">{t("notes.showResolved", { count: resolvedCount })}</Label>
				</div>
			</div>
			{notes.length === 0 && rootNotes.length === 0 && <p className="text-muted-foreground text-xs">{t("notes.none")}</p>}
			{notes.length > 0 && list({ items: notes, label: t("notes.title"), onJump: jump })}
			{root.sceneId && rootNotes.length > 0 && (
				<div className="flex flex-col gap-1" data-root-notes>
					<p className="text-muted-foreground text-xs font-medium">{rootLabel}</p>
					{list({ items: rootNotes, label: rootLabel, onJump: (bookmark) => void jumpToRoot(bookmark), sceneId: root.sceneId })}
				</div>
			)}
			{projectId && handOff.open + handOff.rejected > 0 && (
				<CopyButton
					className="w-full"
					text={notesPrompt({ id: projectId, name: projectName }, handOff.open, handOff.rejected)}
					label={t("notes.sendToAi")}
					copiedLabel={t("notes.sentToAi")}
				/>
			)}
		</div>
	);
}
