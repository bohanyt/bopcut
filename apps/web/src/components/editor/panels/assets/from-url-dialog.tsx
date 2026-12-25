"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEditor } from "@/editor/use-editor";
import type { MediaImportSession } from "@/core/managers/media-manager";
import type { MediaAsset } from "@/media/types";
import { putOnTimeline } from "@/media/put-on-timeline";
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
import { Skeleton } from "@/components/ui/skeleton";
import { formatTime, isHttpUrl, normalizeSectionRequest, parseTime, type SectionRequest } from "@/retrieval/time";
import { SaidInLink } from "./said-in-link";
import { FETCH_ID_HEADER, type FetchProgress } from "@/media/convert-progress";
import { fetchStatus, needsSetup } from "@/media/fetch-status";
import { generateUUID } from "@/utils/id";

type Retrieved = { path: string; name: string; error?: string };
/** What the server read about the link (`{kind:"info"}`): shown above the ranges. */
type LinkInfo = { title?: string; channel?: string; duration?: number; thumbnail?: string; live?: boolean; wasLive?: boolean; window?: { start: number; end: number } };
/** A range, or the last seconds of a live stream that is still running. */
type Wanted = SectionRequest | { url: string; last: number; audioOnly?: boolean };
type Range = { id: number; start: string; end: string };

/** At most this many ranges are fetched in one go. */
export const MAX_RANGES = 10;
/** How long the link field rests before the link is read for its title and thumbnail. */
const INFO_DELAY_MS = 600;
/** What a running stream can give moves on: it is read again when the dialog is used after this long. */
const LIVE_INFO_MS = 60_000;
/** The last seconds of a running stream offered with one press, where it still goes back that far. */
const LAST_SECONDS = [30, 60, 120, 300, 600];

export { fetchStatus, needsSetup };

/**
 * Adds sections of an online video (or only their sound) to the project. The server fetches just each
 * range with yt-dlp, one after another, so a few parts of a long stream arrive without downloading the
 * whole video. Once the link is read its title and thumbnail show; Put on the timeline places the parts
 * in order once they are imported. Of a live stream that is still running, its last seconds come with one press.
 * What is said in it can be read there, to pick a part by its words.
 */
export function FromUrlDialog({
	open,
	onOpenChange,
	link: givenLink,
	onFiles,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** The link it opens with, such as that of a dropped video too long to fetch whole. */
	link?: string | null;
	/** Imports the files; the assets it gives back (in the files' order) are what Put on the timeline places. */
	onFiles: (files: File[], session: MediaImportSession) => Promise<MediaAsset[] | void> | MediaAsset[] | void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const [url, setUrl] = useState("");
	const rangeIds = useRef(1);
	const [ranges, setRanges] = useState<Range[]>([{ id: 0, start: "", end: "" }]);
	const [audioOnly, setAudioOnly] = useState(false);
	const [putOn, setPutOn] = useState(false);
	const [busy, setBusy] = useState(false);
	// The range being fetched, from 0.
	const [current, setCurrent] = useState(0);
	const [progress, setProgress] = useState<FetchProgress | null>(null);
	// `range` (from 1) names the range the error is about when there are several.
	const [error, setError] = useState<{ message: string; range: number | null } | null>(null);
	const [info, setInfo] = useState<{ url: string; value: LinkInfo; at: number } | null>(null);
	// The site is being asked what the link is, which can take several seconds.
	const [looking, setLooking] = useState(false);
	// A range just added takes focus; a range removed gives it to Add another range.
	const focusAfter = useRef<"added" | "removed" | null>(null);
	const addRangeButton = useRef<HTMLButtonElement>(null);
	// While fetching, the fields and Add are off: focus waits on Cancel, which stops it.
	const cancelButton = useRef<HTMLButtonElement>(null);
	// The fetch running now: Cancel, Escape or the close button stop it (the server stops yt-dlp when the
	// request goes away) and the person keeps editing.
	const running = useRef<AbortController | null>(null);
	useEffect(() => () => running.current?.abort(), []);
	/** Ends `controller`'s fetch here (it may still be running, aborted): the form takes a new one. */
	const release = (controller: AbortController | null) => {
		if (!controller || running.current !== controller) return;
		running.current = null;
		setBusy(false);
		setProgress(null);
	};
	const close = () => {
		const controller = running.current;
		controller?.abort();
		release(controller);
		onOpenChange(false);
	};

	useEffect(() => {
		if (!open || !givenLink) return;
		setUrl(givenLink);
		// Dropped or pasted into the project: what is picked of it goes where the whole would have gone.
		setPutOn(true);
	}, [open, givenLink]);

	// The link is read for its title and thumbnail once typing rests (not while fetching; once per link).
	const link = url.trim();
	useEffect(() => {
		if (!open || busy || !isHttpUrl(link)) return;
		if (info?.url === link && !(info.value.live && Date.now() - info.at > LIVE_INFO_MS)) return;
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			setLooking(true);
			try {
				const res = await fetch("/api/agent/retrieve", {
					method: "POST",
					signal: controller.signal,
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ kind: "info", url: link }),
				});
				const value = (await res.json().catch(() => null)) as LinkInfo | null;
				if (res.ok && value && !controller.signal.aborted) setInfo({ url: link, value, at: Date.now() });
			} catch {
				// The title is a help, not a step: Add says what is wrong with the link.
			}
			if (!controller.signal.aborted) setLooking(false);
		}, INFO_DELAY_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
			setLooking(false);
		};
	}, [open, busy, link, info]);
	const shown = info?.url === link ? info.value : null;

	useEffect(() => {
		const after = focusAfter.current;
		focusAfter.current = null;
		if (after === "added") document.getElementById(fieldId("start", ranges.length - 1))?.focus();
		if (after === "removed") addRangeButton.current?.focus();
	}, [ranges.length]);
	const setRange = (id: number, change: Partial<Omit<Range, "id">>) => setRanges((all) => all.map((range) => (range.id === id ? { ...range, ...change } : range)));
	const addRange = () => {
		focusAfter.current = "added";
		setRanges((all) => (all.length >= MAX_RANGES ? all : [...all, { id: rangeIds.current++, start: "", end: "" }]));
	};
	const removeRange = (id: number) => {
		focusAfter.current = "removed";
		setRanges((all) => (all.length > 1 ? all.filter((range) => range.id !== id) : all));
	};

	/** The range the last lines went into: other lines go there too, until a range is added. */
	const pickedRange = useRef<number | null>(null);
	const takeLines = ({ start, end }: { start: number; end: number }) => {
		const into = ranges.find((range) => !range.start && !range.end) ?? ranges.find(({ id }) => id === pickedRange.current) ?? ranges[ranges.length - 1];
		pickedRange.current = into.id;
		setError(null);
		setRange(into.id, { start: formatTime(start), end: formatTime(end) });
	};
	const typedStart = parseTime(ranges[0].start), typedEnd = parseTime(ranges[0].end);
	const typed = typedEnd > typedStart ? { start: typedStart, end: typedEnd } : null;

	/** Fetches one range and reads it into a file; throws with the server's reason. */
	const fetchRange = async (request: Wanted, signal: AbortSignal, controller: AbortController): Promise<File> => {
		// The server says how the fetch is getting on as FFmpeg reports it (an event stream; nothing polls).
		const id = generateUUID();
		const events = typeof EventSource === "function" ? new EventSource(`/api/agent/retrieve?progress=${id}`) : null;
		events?.addEventListener("progress", (event) => {
			if (running.current !== controller) return;
			try {
				const sent: unknown = JSON.parse((event as MessageEvent<string>).data);
				if (sent && typeof sent === "object" && "stage" in sent && sent.stage === "fetching") setProgress(sent as FetchProgress);
			} catch {
				// A malformed event leaves the status as it was.
			}
		});
		events?.addEventListener("done", () => events.close());
		try {
			const res = await fetch("/api/agent/retrieve", {
				method: "POST",
				signal,
				headers: { "Content-Type": "application/json", [FETCH_ID_HEADER]: id },
				body: JSON.stringify({ kind: "section", ...request }),
			});
			events?.close();
			const body = (await res.json().catch(() => ({}))) as Retrieved;
			if (!res.ok) throw new Error(body.error ?? `request failed (${res.status})`);
			const file = await fetch(`/api/agent/file?p=${encodeURIComponent(body.path)}`, { signal });
			if (!file.ok) throw new Error("the fetched file could not be read");
			const blob = await file.blob();
			const ext = body.path.split(".").pop() ?? "mp4";
			return new File([blob], `${body.name}.${ext}`, { type: blob.type });
		} finally {
			events?.close();
		}
	};

	/** The Assets panel imports the files with its own progress and errors; then they may go on the timeline. */
	const importFiles = async (files: File[], session: MediaImportSession, place: boolean, sceneId: string | undefined) => {
		try {
			const assets = await onFiles(files, session);
			if (!place || !assets?.length || session.signal.aborted) return;
			if (editor.scenes.getActiveSceneOrNull()?.id !== sceneId) toast.info(t("media.sceneChanged"));
			else if (putOnTimeline(editor, assets) === "mainLocked") toast.info(t("assets.putMainLocked"));
		} catch (importError) {
			console.error("Adding the fetched sections failed:", importError);
		}
	};

	const submit = () => {
		const requests: SectionRequest[] = [];
		for (const [index, range] of ranges.entries()) {
			const request = normalizeSectionRequest({ url: link, start: range.start.trim(), end: range.end.trim(), audioOnly }, Number.POSITIVE_INFINITY);
			if (!request.ok) {
				setError({ message: request.error, range: ranges.length > 1 ? index + 1 : null });
				return;
			}
			requests.push(request.value);
		}
		return run(requests);
	};

	/** Fetches what is wanted, one after another, and adds it; then the dialog closes. */
	const run = async (requests: Wanted[]) => {
		// One fetch at a time, also for two submits before `busy` shows.
		if (running.current) return;
		const session = editor.media.startImport();
		if (!session) return;
		const controller = new AbortController();
		running.current = controller;
		const signal = AbortSignal.any([session.signal, controller.signal]);
		const place = putOn;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		cancelButton.current?.focus();
		setBusy(true);
		setError(null);
		const files: File[] = [];
		let failed: { index: number; message: string } | null = null;
		// One range after another: each fetch is a yt-dlp run of its own.
		for (const [index, request] of requests.entries()) {
			setCurrent(index);
			setProgress(null);
			try {
				files.push(await fetchRange(request, signal, controller));
			} catch (e) {
				if (!signal.aborted) failed = { index, message: e instanceof Error ? e.message : String(e) };
				break;
			}
		}
		// Cancelled, also once files arrived: nothing is added.
		if (signal.aborted) {
			release(controller);
			return;
		}
		release(controller);
		if (failed) {
			// What arrived is added; the ranges left stay in the form with the reason, for another try.
			const left = requests.length - failed.index;
			if (!("last" in requests[0])) setRanges((all) => all.slice(failed.index));
			setError({ message: failed.message, range: left > 1 ? 1 : null });
		} else {
			// Every range is here: the dialog closes now (a Cancel later could not stop the import).
			onOpenChange(false);
			// The link of a running stream stays: the next moment is picked from it too.
			if (!shown?.live) setUrl("");
			setRanges([{ id: rangeIds.current++, start: "", end: "" }]);
		}
		if (files.length) void importFiles(files, session, place, sceneId);
	};

	const several = ranges.length > 1;
	const live = shown?.live ? shown.window : undefined;
	const lastSeconds = live ? LAST_SECONDS.filter((seconds) => seconds <= live.end - live.start) : [];
	const status = !busy ? null
		: requests(ranges.length, current, t) + fetchStatus(t, progress);

	return (
		<Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
			{/* A tap or click beside the dialog does not throw away a fetch: Cancel, Escape and the close button do. */}
			<DialogContent onInteractOutside={(event) => busy && event.preventDefault()}>
				{/* A form: Enter in any field adds the sections. */}
				<form
					className="contents"
					onSubmit={(event) => {
						event.preventDefault();
						if (!busy && link) void submit();
					}}
				>
				<DialogHeader>
					<DialogTitle>{t("assets.addFromLink")}</DialogTitle>
					<DialogDescription>
						{t("assets.sectionHint")}
					</DialogDescription>
				</DialogHeader>
				<DialogBody className="flex max-h-[70dvh] flex-col gap-3 overflow-y-auto">
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="from-url-link">{t("assets.link")}</Label>
						<Input id="from-url-link" placeholder="https://..." value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy} />
					</div>
					{looking && !shown && (
						// As large as the card that takes its place, so the fields below move once.
						<div role="status" className="flex items-center gap-3 rounded-md border p-2" data-link-looking="">
							<Skeleton className="aspect-video w-24 shrink-0 rounded-sm" />
							<span className="text-muted-foreground text-sm">{t("assets.linkLooking")}</span>
						</div>
					)}
					{shown?.title && (
						<div className="flex min-w-0 items-center gap-3 rounded-md border p-2" data-link-info="">
							{shown.thumbnail && (
								// The video's own picture, from its site (as the link is): no need to fetch it here first.
								<img src={shown.thumbnail} alt="" referrerPolicy="no-referrer" className="aspect-video w-24 shrink-0 rounded-sm object-cover" />
							)}
							<div className="flex min-w-0 flex-col">
								<span className="truncate text-sm font-medium" title={shown.title}>{shown.title}</span>
								<span className="text-muted-foreground truncate text-xs tabular-nums">
									{shown.live && <span className="text-destructive font-medium">{t("live.now")}</span>}
									{shown.live && shown.channel && " · "}
									{[shown.channel, shown.duration != null && formatTime(shown.duration)].filter(Boolean).join(" · ")}
								</span>
							</div>
						</div>
					)}
					{live && (
						<div className="flex flex-col gap-2" data-live="">
							{lastSeconds.length > 0 && (
								<div role="group" aria-labelledby="from-url-last" className="flex flex-wrap items-center gap-2">
									<span id="from-url-last" className="text-sm font-medium">{t("live.last")}</span>
									{lastSeconds.map((seconds) => (
										<Button key={seconds} type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run([{ url: link, last: seconds, ...(audioOnly && { audioOnly }) }])}>
											{seconds < 60 ? t("live.seconds", { count: seconds }) : t("live.minutes", { count: seconds / 60 })}
										</Button>
									))}
								</div>
							)}
							<p className="text-muted-foreground text-xs tabular-nums">
								{t("live.rangeHint", { from: formatTime(Math.ceil(live.start)), to: formatTime(Math.floor(live.end)) })}
							</p>
						</div>
					)}
					{shown && (live || !shown.live) && (
						<SaidInLink key={link} link={link} live={live} wasLive={shown.wasLive} typed={typed} disabled={busy} projectId={editor.project.getActiveOrNull()?.metadata.id} onPick={takeLines} />
					)}
					<div className="flex flex-col gap-2">
						{ranges.map((range, index) => (
							// Each range is a group: with several, its fields say which range they belong to.
							<fieldset key={range.id} className="flex min-w-0 items-end gap-3" data-range="">
								<legend className="sr-only">{t("assets.rangeN", { n: index + 1 })}</legend>
								<div className="flex min-w-0 flex-1 flex-col gap-1.5">
									{index === 0 && <Label htmlFor={fieldId("start", 0)}>{t("assets.start")}</Label>}
									<Input
										id={fieldId("start", index)}
										aria-label={several || index > 0 ? t("assets.rangeStart", { n: index + 1 }) : undefined}
										placeholder="1:02:03"
										value={range.start}
										onChange={(e) => setRange(range.id, { start: e.target.value })}
										disabled={busy}
									/>
								</div>
								<div className="flex min-w-0 flex-1 flex-col gap-1.5">
									{index === 0 && <Label htmlFor={fieldId("end", 0)}>{t("assets.end")}</Label>}
									<Input
										id={fieldId("end", index)}
										aria-label={several || index > 0 ? t("assets.rangeEnd", { n: index + 1 }) : undefined}
										placeholder="1:02:25"
										value={range.end}
										onChange={(e) => setRange(range.id, { end: e.target.value })}
										disabled={busy}
									/>
								</div>
								{several && (
									<Button
										type="button"
										variant="ghost"
										size="icon"
										className="mb-1 shrink-0"
										aria-label={t("assets.removeRange", { n: index + 1 })}
										onClick={() => removeRange(range.id)}
										disabled={busy}
									>
										<HugeiconsIcon icon={Cancel01Icon} />
									</Button>
								)}
							</fieldset>
						))}
						{ranges.length < MAX_RANGES && (
							<Button ref={addRangeButton} type="button" variant="ghost" size="sm" className="self-start" onClick={addRange} disabled={busy} data-add-range="">
								<HugeiconsIcon icon={Add01Icon} />
								{t("assets.addRange")}
							</Button>
						)}
					</div>
					<div className="flex flex-wrap items-center gap-x-5 gap-y-2">
						<div className="flex items-center gap-2">
							<Checkbox id="from-url-audio" checked={audioOnly} onCheckedChange={(v) => setAudioOnly(v === true)} disabled={busy} />
							<Label htmlFor="from-url-audio">{t("assets.soundOnly")}</Label>
						</div>
						<div className="flex items-center gap-2">
							<Checkbox id="from-url-timeline" checked={putOn} onCheckedChange={(v) => setPutOn(v === true)} disabled={busy} />
							<Label htmlFor="from-url-timeline">{t("assets.putOnTimeline")}</Label>
						</div>
					</div>
					{error && (
						<div role="alert" className="flex flex-col gap-1 text-sm">
							<p className="text-destructive">
								{error.range !== null && `${t("assets.rangeN", { n: error.range })}: `}
								{localizeErrorDetail(error.message, t)}
							</p>
							{/* A missing tool or a site that wants a login: Setup says how to fix it. */}
							{needsSetup(error.message) && (
								<a href="/?tab=setup" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{t("setup.open")}</a>
							)}
						</div>
					)}
					<p role="status" className="text-muted-foreground text-sm tabular-nums empty:hidden">{status}</p>
				</DialogBody>
				<DialogFooter>
					<Button ref={cancelButton} type="button" variant="outline" onClick={close}>
						{t("common.cancel")}
					</Button>
					<Button type="submit" disabled={busy || !link}>
						{busy ? t("assets.fetching") : t("common.add")}
					</Button>
				</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** The first range keeps the ids the form always had; the others are numbered from 2. */
const fieldId = (field: "start" | "end", index: number) => (index === 0 ? `from-url-${field}` : `from-url-${field}-${index + 1}`);

/** "Range 2 of 3 · " while several are fetched, else nothing. */
function requests(count: number, current: number, t: ReturnType<typeof useI18n>["t"]): string {
	return count > 1 ? `${t("assets.rangeOf", { n: current + 1, count })} · ` : "";
}
