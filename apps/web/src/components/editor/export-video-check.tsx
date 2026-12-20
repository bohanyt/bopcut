"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ScanSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { VideoCheck, VideoFinding } from "@/export/video-check";
import { checkVideo } from "@/export/video-check-client";
import { useI18n } from "@/i18n/provider";
import { formatTime } from "@/retrieval/time";

type Translate = ReturnType<typeof useI18n>["t"];

/** The check of a finished video: how far it has got, what it found, or that it could not be done. */
export type VideoCheckState =
	| { status: "running"; progress: number }
	| { status: "done"; check: VideoCheck }
	| { status: "failed" };

/**
 * The check of `video`, started by hand. It goes on until it ends, is cancelled, or `video` is another one (or
 * none), also while the panel is closed; `onEnd` hears how it ended.
 */
export function useVideoCheck(video: { file: Blob; sound: boolean } | null, onEnd: (state: VideoCheckState) => void) {
	const [state, setState] = useState<VideoCheckState | null>(null);
	const running = useRef<AbortController | null>(null);
	const ended = useRef(onEnd);
	useEffect(() => {
		ended.current = onEnd;
	});
	const cancel = () => {
		running.current?.abort();
		running.current = null;
		setState(null);
	};
	useEffect(() => cancel, [video]);
	const start = async () => {
		if (!video || running.current) return;
		const controller = new AbortController();
		const { signal } = controller;
		running.current = controller;
		setState({ status: "running", progress: 0 });
		let next: VideoCheckState;
		try {
			const check = await checkVideo(video.file, {
				sound: video.sound,
				signal,
				onProgress: (progress) => !signal.aborted && setState({ status: "running", progress }),
			});
			next = { status: "done", check };
		} catch (error) {
			if (!signal.aborted) console.warn("The finished video could not be checked:", error);
			next = { status: "failed" };
		}
		if (signal.aborted) return;
		running.current = null;
		setState(next);
		ended.current(next);
	};
	return { state, start, cancel };
}

/** What a finding in the finished video says. */
export function videoFindingMessage(t: Translate, { kind, at, to }: VideoFinding): string {
	return t(kind === "black" ? "export.videoCheck.black" : "export.videoCheck.silent", { from: formatTime(at), to: formatTime(to) });
}

/** What a check says in one line: how many places to look at, or that it found none. */
export function videoCheckSummary(t: Translate, { findings, heard }: VideoCheck, sound: boolean): string {
	if (findings.length) return findings.length === 1 ? t("export.videoCheck.foundOne") : t("export.videoCheck.found", { count: findings.length });
	return t(sound && heard ? "export.videoCheck.clear" : "export.videoCheck.clearPicture");
}

export type FindingRow = { key: string; kind: string; message: string; about?: string; onGoThere: () => void };

/** Findings, each with its time and Go there. */
export function FindingList({ rows }: { rows: FindingRow[] }) {
	const { t } = useI18n();
	const listId = useId();
	return (
		<ul data-export-checks="" className="-mx-1 flex max-h-48 flex-col overflow-y-auto">
			{rows.map(({ key, kind, message, about, onGoThere }, index) => (
				<li key={key} data-export-check={kind} className="flex items-center gap-2 px-1 py-1">
					<span id={`${listId}-${index}`} className="flex min-w-0 flex-1 flex-col text-xs">
						<span>{message}</span>
						{about && <span className="text-muted-foreground truncate">{about}</span>}
					</span>
					<Button variant="outline" size="sm" className="h-7 shrink-0 px-2 text-xs" aria-describedby={`${listId}-${index}`} onClick={onGoThere}>
						{t("export.check.goThere")}
					</Button>
				</li>
			))}
		</ul>
	);
}

/** Check the video in the Done view: the button, its progress, and what it found. */
export function VideoCheckSection({ state, sound, edited, onStart, onCancel, onGoThere }: {
	state: VideoCheckState | null;
	/** The video was made with sound. */
	sound: boolean;
	/** The timeline changed since the export, so a finding's time may be elsewhere on it. */
	edited: boolean;
	onStart: () => void;
	onCancel: () => void;
	onGoThere: (finding: VideoFinding) => void;
}) {
	const { t } = useI18n();
	const status = state?.status;
	const result = useRef<HTMLDivElement>(null);
	const before = useRef(status);
	// The button that had focus is gone once the check is done: what it found takes it.
	useEffect(() => {
		if (before.current === "running" && status === "done" && (!document.activeElement || document.activeElement === document.body)) result.current?.focus();
		before.current = status;
	}, [status]);
	if (state?.status === "done") {
		const { findings, heard } = state.check;
		return (
			<div ref={result} tabIndex={-1} className="flex flex-col gap-1 rounded-md border p-2 outline-none" data-video-check="done">
				<p role="status" className="text-xs font-medium">{videoCheckSummary(t, state.check, sound)}</p>
				{!heard && <p className="text-muted-foreground text-xs">{t("export.videoCheck.unheard")}</p>}
				{findings.length > 0 && edited && <p className="text-muted-foreground text-xs">{t("export.videoCheck.edited")}</p>}
				{findings.length > 0 && (
					<FindingList rows={findings.map((finding) => ({
						key: `${finding.kind}-${finding.at}`,
						kind: finding.kind,
						message: videoFindingMessage(t, finding),
						onGoThere: () => onGoThere(finding),
					}))} />
				)}
			</div>
		);
	}
	const percent = state?.status === "running" ? Math.round(state.progress * 100) : null;
	return (
		<div className="flex flex-col gap-2" data-video-check={status ?? ""}>
			{percent !== null && (
				<div className="flex flex-col gap-2">
					<p className="text-muted-foreground flex justify-between text-xs">
						<span role="status">{t("export.videoCheck.running")}</span>
						<span className="tabular-nums">{percent}%</span>
					</p>
					<Progress value={percent} aria-label={t("export.videoCheck.running")} className="w-full" />
					<p className="text-muted-foreground text-xs">{t("export.videoCheck.keepsRunning")}</p>
				</div>
			)}
			{status === "failed" && <p role="status" className="text-xs">{t("export.videoCheck.failed")}</p>}
			{/* One button through it all, so the keyboard stays on it. */}
			<Button variant="outline" className="gap-2" title={percent === null ? t("export.videoCheck.hint") : undefined} onClick={percent === null ? onStart : onCancel}>
				{percent === null && <ScanSearch className="size-4" />}
				{t(percent === null ? "export.videoCheck.action" : "common.cancel")}
			</Button>
		</div>
	);
}
