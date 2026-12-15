"use client";

import { useCallback, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { useAppliedDraft, type AppliedDraft } from "../applied-draft";
import { ChangeList } from "./applied-draft-card";

/**
 * The drafts applied in this tab to the open project, newest first (#1731): when each came, how many
 * changes it made, whether it was undone, and What changed, which goes to a change on the timeline (then
 * `onChoose`). Nothing is read or written: they are the ones the draft card showed.
 */
export function SessionDrafts({ projectId, onChoose }: { projectId: string | null; onChoose?: () => void }) {
	const { t } = useI18n();
	const headingId = useId();
	const session = useAppliedDraft((state) => state.session);
	const drafts = session.filter((draft) => draft.projectId === projectId);
	return (
		<section className="flex min-w-0 flex-col gap-2" aria-labelledby={headingId} data-session-drafts="">
			<h3 id={headingId} className="text-sm font-medium">{t("aiIndicator.drafts")}</h3>
			{drafts.length === 0 ? (
				<p className="text-muted-foreground text-sm">{t("aiIndicator.noDrafts")}</p>
			) : (
				<ul className="flex flex-col divide-y rounded-md border">
					{drafts.map((draft) => <DraftRow key={draft.id} draft={draft} onChoose={onChoose} />)}
				</ul>
			)}
		</section>
	);
}

function DraftRow({ draft, onChoose }: { draft: AppliedDraft; onChoose?: () => void }) {
	const { t, locale } = useI18n();
	const [open, setOpen] = useState(false);
	const listId = useId();
	const undone = useEditor(useCallback((e) => e.command.stepState(draft.command) === "undone", [draft]));
	const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(draft.at);
	const counts = [
		draft.applied === 1 ? t("aiIndicator.changes.one") : t("aiIndicator.changes.many", { count: draft.applied }),
		draft.failed > 0 && t("draftCard.failed", { count: draft.failed }),
		undone && t("aiIndicator.undone"),
	].filter(Boolean).join(" · ");
	return (
		<li className="flex flex-col" data-session-draft={draft.id}>
			<div className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm">
				<time dateTime={new Date(draft.at).toISOString()} className="text-muted-foreground shrink-0 text-xs tabular-nums">{time}</time>
				<span className="min-w-0 flex-1 truncate" title={draft.label ?? undefined}>{draft.label ?? t("aiIndicator.untitledDraft")}</span>
				<span className="text-muted-foreground shrink-0 text-xs">{counts}</span>
				<Button type="button" variant="ghost" size="sm" className="h-7 shrink-0" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
					{t("draftCard.whatChanged")}
				</Button>
			</div>
			{/* Always there, so aria-controls names an element; a long list scrolls in its own box. */}
			<div id={listId} hidden={!open} className="max-h-72 overflow-y-auto border-t">
				{open && <ChangeList draft={draft} onChoose={onChoose} />}
			</div>
		</li>
	);
}
