"use client";

// The notes on this scene in one list, for coming back from the AI app: each with its time and the
// latest reply, a jump to it, and resolve. Read from the editor's own state (nothing is polled).
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { DEFAULT_FPS } from "@/fps/defaults";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { formatTime } from "@/retrieval/time";
import type { Bookmark } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { mediaTimeToSeconds, snapSeekMediaTime } from "@/wasm";
import { noteBookmarks } from "../open-notes";

const NO_BOOKMARKS: Bookmark[] = [];

/** The active scene's bookmarks (the same array until they change). */
export function useSceneBookmarks(): readonly Bookmark[] {
	return useEditor((e) => e.scenes.getActiveSceneOrNull()?.bookmarks ?? NO_BOOKMARKS);
}

/** The list inside the toolbar's Notes popover. */
export function NotesList() {
	const { t } = useI18n();
	const editor = useEditor();
	const bookmarks = useSceneBookmarks();
	const [showResolved, setShowResolved] = useState(false);
	const switchId = useId();
	const notes = useMemo(() => noteBookmarks(bookmarks, { resolved: showResolved }), [bookmarks, showResolved]);
	const resolvedCount = useMemo(() => bookmarks.filter((bookmark) => bookmark.note?.trim() && bookmark.resolved).length, [bookmarks]);

	const jump = (bookmark: Bookmark) => {
		const fps = editor.project.getActiveOrNull()?.settings.fps ?? DEFAULT_FPS;
		editor.playback.seek({ time: snapSeekMediaTime({ time: bookmark.time, duration: editor.timeline.getTotalDuration(), fps }) });
		// A note far along the timeline comes into view.
		editor.playback.revealPlayhead();
	};

	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2">
				<p className="text-sm font-medium">{t("notes.title")}</p>
				<div className="flex items-center gap-1.5">
					<Switch id={switchId} checked={showResolved} onCheckedChange={setShowResolved} disabled={!resolvedCount} data-notes-resolved />
					<Label htmlFor={switchId} className="text-muted-foreground text-xs">{t("notes.showResolved", { count: resolvedCount })}</Label>
				</div>
			</div>
			{notes.length === 0 ? (
				<p className="text-muted-foreground text-xs">{t("notes.none")}</p>
			) : (
				<ul className="-mx-1 flex max-h-80 flex-col gap-1 overflow-y-auto" aria-label={t("notes.title")}>
					{notes.map((bookmark) => {
						const reply = bookmark.replies?.at(-1);
						const seconds = mediaTimeToSeconds({ time: bookmark.time });
						return (
							<li key={bookmark.id ?? String(bookmark.time)} data-note-time={seconds} className={cn("hover:bg-accent/60 flex items-start gap-2 rounded px-1 py-1.5", bookmark.resolved && "opacity-60")}>
								<button
									type="button"
									className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left"
									aria-label={t("notes.jump", { time: formatTime(seconds) })}
									onClick={() => jump(bookmark)}
								>
									<span className="text-muted-foreground font-mono text-[11px]">
										{formatTime(seconds)} · {t(bookmark.author === "agent" ? "notes.byAi" : "notes.byYou")}
									</span>
									<span className="line-clamp-2 text-xs break-words">{bookmark.note}</span>
									{reply && (
										<span className="text-muted-foreground line-clamp-2 text-[11px] break-words">
											{t(reply.author === "agent" ? "notes.replyAi" : "notes.replyYou", { text: reply.text })}
										</span>
									)}
								</button>
								<Button
									variant="outline"
									size="sm"
									className="h-6 shrink-0 px-2 text-[11px]"
									onClick={() => void editor.scenes.updateBookmark({ time: bookmark.time, bookmark, updates: { resolved: !bookmark.resolved } })}
								>
									{bookmark.resolved ? t("bookmark.reopen") : t("bookmark.resolve")}
								</Button>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
