"use client";

import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { formatProjectDuration } from "@/project/duration-label";
import { keepVersion, restoreVersion } from "@/project/versions";
import { useVersionsDialog } from "@/project/versions-dialog-state";
import { storageService } from "@/services/storage/service";
import type { ProjectVersion } from "@/services/storage/types";
import { formatDateTime } from "@/utils/date";
import { cn } from "@/utils/ui";

/**
 * Earlier versions of the open project (#1734): the ones bopcut kept by itself and the ones the person
 * saved, with going back to one. No question is asked first: the project as it is now is kept as a
 * version too, and Undo brings it back.
 */
export function VersionsDialog({ menu }: { menu: RefObject<HTMLElement | null> }) {
	const { t } = useI18n();
	const open = useVersionsDialog((state) => state.open);
	const setOpen = (open: boolean) => useVersionsDialog.setState({ open });
	const content = useRef<HTMLDivElement>(null);
	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogContent
				ref={content}
				className="max-h-[calc(100dvh-2rem)] max-w-xl grid-rows-[auto_minmax(0,1fr)]"
				// The dialog, not its name field: on a phone the keyboard would cover the list.
				onOpenAutoFocus={(event) => { event.preventDefault(); content.current?.focus(); }}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					const { opener } = useVersionsDialog.getState();
					// The draft card that opened it is gone after a restore.
					(opener?.isConnected ? opener : menu.current)?.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("versions.title")}</DialogTitle>
					<DialogDescription>{t("versions.description")}</DialogDescription>
				</DialogHeader>
				<DialogBody className="min-w-0 overflow-y-auto">
					<Versions onRestored={() => setOpen(false)} />
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}

/** How a button looks while something is under way. It is not `disabled`, which would take the keyboard focus off it. */
const WAITING = "aria-disabled:cursor-default aria-disabled:opacity-50";

type List = { versions: ProjectVersion[] } | { error: string } | null;

/** The dialog's content: saving a version, and the list of them. */
export function Versions({ onRestored }: { onRestored: () => void }) {
	const { t } = useI18n();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const [list, setList] = useState<List>(null);
	const [name, setName] = useState("");
	/** What is under way: saving a version, or the id of the one being restored or deleted. */
	const [busy, setBusy] = useState<string | null>(null);
	/** What the last action did or why it failed, read out where it happened. */
	const [note, setNote] = useState<{ text: string; failed?: boolean } | null>(null);
	const nameId = useId();
	const listArea = useRef<HTMLDivElement>(null);

	const explain = useCallback((error: unknown) => (error instanceof Error ? localizeErrorDetail(error.message, t) : t("common.tryAgain")), [t]);
	const load = useCallback(async (signal?: AbortSignal) => {
		if (!projectId) return;
		try {
			const versions = await storageService.listProjectVersions({ projectId, signal });
			if (!signal?.aborted) setList({ versions });
		} catch (error) {
			if (!signal?.aborted) setList({ error: explain(error) });
		}
	}, [projectId, explain]);
	useEffect(() => {
		const controller = new AbortController();
		void load(controller.signal);
		return () => controller.abort();
	}, [load]);

	const run = async (what: string, failed: string, action: () => Promise<void>) => {
		if (busy) return;
		setBusy(what);
		setNote(null);
		try {
			await action();
		} catch (error) {
			setNote({ text: `${failed} ${explain(error)}`, failed: true });
		} finally {
			setBusy(null);
		}
	};
	const save = () => run("save", t("versions.saveFailed"), async () => {
		const { made, version } = await keepVersion({ editor, kind: "saved", label: name.trim() || undefined });
		setName("");
		setNote({ text: made ? t("versions.saved") : t("versions.savedSame", { name: versionTitle(version, t) }) });
		await load();
	});
	const restore = (version: ProjectVersion) => run(version.id, t("versions.restoreFailed"), async () => {
		const { changed, saveError } = await restoreVersion({ editor, versionId: version.id });
		if (!changed) {
			setNote({ text: t("versions.same") });
			return;
		}
		if (saveError) toast.error(t("versions.restoredUnsaved"), { description: localizeErrorDetail(saveError, t) });
		else toast.success(t("versions.restored"), { description: t("versions.restoredUndo") });
		onRestored();
	});
	const remove = (version: ProjectVersion) => run(version.id, t("versions.deleteFailed"), async () => {
		if (!projectId) return;
		await storageService.deleteProjectVersion({ projectId, versionId: version.id });
		setNote({ text: t("versions.deleted") });
		await load();
		// Its button is gone with its row. Not the name field: on a phone the keyboard would cover the list.
		listArea.current?.focus();
	});

	return (
		<>
			<form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
				<Label htmlFor={nameId}>{t("versions.name")}</Label>
				<div className="flex gap-2">
					<Input id={nameId} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} placeholder={t("versions.namePlaceholder")} containerClassName="min-w-0 flex-1" />
					<Button type="submit" variant="outline" className={WAITING} aria-disabled={busy !== null || undefined}>{t(busy === "save" ? "versions.saving" : "versions.save")}</Button>
				</div>
			</form>
			{/* Always there: a live region that comes with its text is often not read out, and the list under it stays put. */}
			<p role="status" className={cn("min-h-5 text-sm", note?.failed ? "text-destructive" : "text-muted-foreground")}>{note?.text}</p>
			<div ref={listArea} tabIndex={-1} className="min-w-0 outline-none">
				{list === null ? (
					<p className="text-muted-foreground text-sm">{t("versions.loading")}</p>
				) : "error" in list ? (
					<div className="flex flex-wrap items-center gap-2 text-sm">
						<p role="alert" className="text-destructive min-w-0 flex-1">{t("versions.loadFailed")} {list.error}</p>
						<Button size="sm" variant="outline" onClick={() => { setList(null); void load(); }}>{t("common.retry")}</Button>
					</div>
				) : list.versions.length === 0 ? (
					<p className="text-muted-foreground text-sm">{t("versions.empty")}</p>
				) : (
					<ul className="flex max-h-[max(10rem,min(24rem,45dvh))] flex-col divide-y overflow-y-auto rounded-md border" aria-label={t("versions.title")}>
						{list.versions.map((version) => (
							<VersionRow key={version.id} version={version} busy={busy} onRestore={() => void restore(version)} onDelete={() => void remove(version)} />
						))}
					</ul>
				)}
			</div>
		</>
	);
}

function VersionRow({ version, busy, onRestore, onDelete }: { version: ProjectVersion; busy: string | null; onRestore: () => void; onDelete: () => void }) {
	const { t, locale } = useI18n();
	/** Deleting cannot be undone, so the row asks first. */
	const [asking, setAsking] = useState<boolean | "cancelled">(false);
	const askId = useId();
	const title = versionTitle(version, t);
	const at = formatDateTime({ date: new Date(version.at), locale });
	const size = [
		version.duration > 0 ? formatProjectDuration(version.duration) : null,
		version.clips === 1 ? t("versions.clips.one") : t("versions.clips.many", { count: version.clips }),
	].filter(Boolean).join(" · ");
	return (
		<li className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm" data-version={version.id} data-version-kind={version.kind}>
			<div className="flex min-w-0 flex-1 flex-col">
				<span className="line-clamp-2 break-words" title={title}>{title}</span>
				{asking === true ? (
					<span id={askId} className="text-xs">{t("versions.deleteAsk")}</span>
				) : (
					<span className="text-muted-foreground text-xs tabular-nums"><time dateTime={version.at}>{at}</time> · {size}</span>
				)}
			</div>
			{asking === true ? (
				<>
					{/* Cancel first, where the trash button was: a double click deletes nothing. */}
					<Button type="button" variant="outline" size="sm" className={cn("shrink-0", WAITING)} autoFocus aria-disabled={busy !== null || undefined} aria-describedby={askId} onClick={() => { if (!busy) setAsking("cancelled"); }}>{t("common.cancel")}</Button>
					<Button type="button" variant="destructive" size="sm" className={cn("shrink-0", WAITING)} aria-disabled={busy !== null || undefined} aria-label={t("versions.deleteNamed", { name: title })} onClick={onDelete}>{t("common.delete")}</Button>
				</>
			) : version.kind === "saved" && (
				<IconTooltip label={t("versions.delete")}>
					<Button type="button" autoFocus={asking === "cancelled"} variant="ghost" size="icon" className={cn("size-8 shrink-0", WAITING)} aria-disabled={busy !== null || undefined} aria-label={t("versions.deleteNamed", { name: title })} onClick={() => { if (!busy) setAsking(true); }}>
						<Trash2 className="size-4" aria-hidden="true" />
					</Button>
				</IconTooltip>
			)}
			{asking !== true && (
				<Button type="button" variant="outline" size="sm" className={cn("shrink-0", WAITING)} aria-disabled={busy !== null || undefined} aria-label={t("versions.restoreNamed", { name: title, time: at })} onClick={onRestore}>
					{t(busy === version.id ? "versions.restoring" : "versions.restore")}
				</Button>
			)}
		</li>
	);
}

/** Why the version was kept, as its row says it: the person's name for it, or what happened then. */
export function versionTitle({ kind, label }: Pick<ProjectVersion, "kind" | "label">, t: ReturnType<typeof useI18n>["t"]): string {
	switch (kind) {
		case "draft":
			return label ? t("versions.beforeDraftNamed", { name: label }) : t("versions.beforeDraft");
		case "export":
			return label ? t("versions.exportedNamed", { name: label }) : t("versions.exported");
		case "restore":
			return t("versions.beforeRestore");
		default:
			return label ?? t("versions.savedByYou");
	}
}
