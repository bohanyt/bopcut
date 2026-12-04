"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import { useEffect, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import type { MediaImportSession } from "@/core/managers/media-manager";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { normalizeSectionRequest } from "@/retrieval/time";

type Retrieved = { path: string; name: string; error?: string };

/** Errors the Setup checklist helps with: yt-dlp or ffmpeg missing, or a site asking to sign in. */
export const needsSetup = (error: string) => /yt-dlp|ffmpeg|cookie|sign in|log ?in|confirm you.re not a bot/i.test(error);

/**
 * Adds a section of an online video (or only its sound) to the project. The server fetches just that
 * range with yt-dlp, so a few seconds of a long stream arrive without downloading the whole video.
 */
export function FromUrlDialog({
	open,
	onOpenChange,
	onFiles,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onFiles: (files: File[], session: MediaImportSession) => Promise<void> | void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const [url, setUrl] = useState("");
	const [start, setStart] = useState("");
	const [end, setEnd] = useState("");
	const [audioOnly, setAudioOnly] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// The fetch running now: Cancel, Escape or the close button stop it (the server stops yt-dlp when the
	// request goes away) and the person keeps editing.
	const running = useRef<AbortController | null>(null);
	useEffect(() => () => running.current?.abort(), []);
	/** Ends `controller`'s fetch here (it may still be running, aborted): the form takes a new one. */
	const release = (controller: AbortController | null) => {
		if (!controller || running.current !== controller) return;
		running.current = null;
		setBusy(false);
	};
	const close = () => {
		const controller = running.current;
		controller?.abort();
		release(controller);
		onOpenChange(false);
	};

	const submit = async () => {
		// One fetch at a time, also for two submits before `busy` shows.
		if (running.current) return;
		const request = normalizeSectionRequest({ url: url.trim(), start: start.trim(), end: end.trim(), audioOnly }, Number.POSITIVE_INFINITY);
		if (!request.ok) {
			setError(request.error);
			return;
		}
		const session = editor.media.startImport();
		if (!session) return;
		const controller = new AbortController();
		running.current = controller;
		const signal = AbortSignal.any([session.signal, controller.signal]);
		setBusy(true);
		setError(null);
		try {
			const res = await fetch("/api/agent/retrieve", {
				method: "POST",
				signal,
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ kind: "section", ...request.value }),
			});
			const body = (await res.json().catch(() => ({}))) as Retrieved;
			if (!res.ok) throw new Error(body.error ?? `request failed (${res.status})`);
			const file = await fetch(`/api/agent/file?p=${encodeURIComponent(body.path)}`, { signal });
			if (!file.ok) throw new Error("the fetched file could not be read");
			const blob = await file.blob();
			// Cancelled once the file arrived: nothing is added.
			if (signal.aborted) return;
			// The file is here: the Assets panel imports it with its own progress and errors, so the dialog
			// closes now (a Cancel later could not stop that import).
			release(controller);
			onOpenChange(false);
			setUrl("");
			setStart("");
			setEnd("");
			const ext = body.path.split(".").pop() ?? "mp4";
			Promise.resolve(onFiles([new File([blob], `${body.name}.${ext}`, { type: blob.type })], session))
				.catch((importError) => console.error("Adding the fetched section failed:", importError));
		} catch (e) {
			if (!signal.aborted) setError(e instanceof Error ? e.message : String(e));
		} finally {
			release(controller);
		}
	};

	return (
		<Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
			{/* A tap or click beside the dialog does not throw away a fetch: Cancel, Escape and the close button do. */}
			<DialogContent onInteractOutside={(event) => busy && event.preventDefault()}>
				{/* A form: Enter in any field adds the section. */}
				<form
					className="contents"
					onSubmit={(event) => {
						event.preventDefault();
						if (!busy && url.trim()) void submit();
					}}
				>
				<DialogHeader>
					<DialogTitle>{t("assets.addFromLink")}</DialogTitle>
					<DialogDescription>
						{t("assets.sectionHint")}
					</DialogDescription>
				</DialogHeader>
				<DialogBody className="flex flex-col gap-3">
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="from-url-link">{t("assets.link")}</Label>
						<Input id="from-url-link" placeholder="https://..." value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy} />
					</div>
					<div className="flex gap-3">
						<div className="flex flex-1 flex-col gap-1.5">
							<Label htmlFor="from-url-start">{t("assets.start")}</Label>
							<Input id="from-url-start" placeholder="1:02:03" value={start} onChange={(e) => setStart(e.target.value)} disabled={busy} />
						</div>
						<div className="flex flex-1 flex-col gap-1.5">
							<Label htmlFor="from-url-end">{t("assets.end")}</Label>
							<Input id="from-url-end" placeholder="1:02:25" value={end} onChange={(e) => setEnd(e.target.value)} disabled={busy} />
						</div>
					</div>
					<div className="flex items-center gap-2">
						<Checkbox id="from-url-audio" checked={audioOnly} onCheckedChange={(v) => setAudioOnly(v === true)} disabled={busy} />
						<Label htmlFor="from-url-audio">{t("assets.soundOnly")}</Label>
					</div>
					{error && (
						<div role="alert" className="flex flex-col gap-1 text-sm">
							<p className="text-destructive">{localizeErrorDetail(error, t)}</p>
							{/* A missing tool or a site that wants a login: Setup says how to fix it. */}
							{needsSetup(error) && (
								<a href="/?tab=setup" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{t("setup.open")}</a>
							)}
						</div>
					)}
					<p role="status" className="text-muted-foreground text-sm empty:hidden">{busy ? t("assets.fetchingSection") : null}</p>
				</DialogBody>
				<DialogFooter>
					<Button type="button" variant="outline" onClick={close}>
						{t("common.cancel")}
					</Button>
					<Button type="submit" disabled={busy || !url.trim()}>
						{busy ? t("assets.fetching") : t("common.add")}
					</Button>
				</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
