"use client";

// What is said in a linked video or a running stream, to pick the part to fetch by its words (#205). A video's
// captions are read as they are; a running stream has none, so its last minutes are heard by the speech-to-text
// service, which needs a key. A stream that is over may also have its live chat: where most people wrote is
// where something happened. Nothing is read until the person asks.
import { Search } from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useWindowedLines } from "@/components/editor/panels/assets/views/windowed-lines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { searchIndex, searchWords } from "@/media/find-moments/search";
import { useWordsAvailable } from "@/media/media-words";
import { formatTime } from "@/retrieval/time";
import type { LinkTranscript } from "@/transcription/link-transcript";
import { isCoarsePointer } from "@/utils/platform";
import { cn } from "@/utils/ui";

type Range = { start: number; end: number };
/** Of a running stream: what one press reads, and at most at once (as the server takes it). */
const STEP_SECONDS = 600;
const MOST_SECONDS = 3600;
/** Room kept around the lines picked, in seconds: automatic captions are off by more than words that were heard. */
const ROOM = { heard: 0.3, creator: 0.5, auto: 1, chat: 5 };
/** A chat writes after the fact: what it reacts to is before the messages. */
const CHAT_LATE = 25;

export function SaidInLink({ link, live, wasLive, typed, disabled, projectId, onPick }: {
	link: string;
	/** What a running stream can give now; without it, the link is a video. */
	live?: Range;
	/** The replay of a stream, which may have a live chat. */
	wasLive?: boolean;
	/** The start and end typed in the form, heard when the video has no captions. */
	typed: Range | null;
	disabled: boolean;
	projectId?: string;
	/** The part of the lines picked. */
	onPick: (range: Range) => void;
}) {
	const { t } = useI18n();
	const available = useWordsAvailable();
	const [read, setRead] = useState<{ transcript: LinkTranscript; at: number } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [reading, setReading] = useState<"said" | "chat" | null>(null);
	const running = useRef<AbortController | null>(null);
	useEffect(() => () => running.current?.abort(), []);

	const ask = async (part: { last: number } | Range | { chat: true } | null) => {
		running.current?.abort();
		const controller = new AbortController();
		running.current = controller;
		setReading(part && "chat" in part ? "chat" : "said");
		setError(null);
		try {
			const res = await fetch("/api/agent/link-transcript", {
				method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ url: link, projectId, ...part }),
			});
			const body = await res.json().catch(() => ({}));
			if (controller.signal.aborted) return;
			if (res.ok) setRead({ transcript: body as LinkTranscript, at: Date.now() });
			else setError(typeof body.error === "string" ? body.error : `request failed (${res.status})`);
		} catch (failure) {
			if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			if (running.current === controller) {
				running.current = null;
				setReading(null);
			}
		}
	};
	const stop = () => {
		running.current?.abort();
		running.current = null;
		setReading(null);
	};

	const heard = read?.transcript.origin === "heard" ? read.transcript.coverage[0] : null;
	/** How long ago the text starts, with `more` before it: always up to now, and only what is new is sent. */
	const lastFrom = (more: number) => (heard && read ? Math.min(MOST_SECONDS, Math.ceil(heard.end - heard.start + (Date.now() - read.at) / 1000 + more)) : STEP_SECONDS);
	const goesFurther = !!live && !!heard && heard.start - live.start > 60 && heard.end - heard.start < MOST_SECONDS - 60;
	const noCaptions = !!error?.startsWith("captions unavailable");
	const needsKey = !!error?.startsWith("A live stream has no captions");

	return (
		<div className="flex flex-col gap-2" data-said="">
			<div className="flex flex-wrap items-center gap-2">
				{(!read || read.transcript.origin === "chat") && (
					<Button type="button" variant="outline" size="sm" disabled={disabled || !!reading || (noCaptions && !typed)} onClick={() => void ask(live ? { last: STEP_SECONDS } : noCaptions ? typed : null)} data-read-said="">
						{live ? t("said.readLast", { count: STEP_SECONDS / 60 }) : t("said.read")}
					</Button>
				)}
				{wasLive && read?.transcript.origin !== "chat" && (
					<Button type="button" variant="outline" size="sm" disabled={disabled || !!reading} onClick={() => void ask({ chat: true })} data-read-chat="">{t("said.chat")}</Button>
				)}
				{read && live && (
					<>
						{goesFurther && <Button type="button" variant="outline" size="sm" disabled={disabled || !!reading} onClick={() => void ask({ last: lastFrom(STEP_SECONDS) })}>{t("said.earlier", { count: STEP_SECONDS / 60 })}</Button>}
						<Button type="button" variant="outline" size="sm" disabled={disabled || !!reading} onClick={() => void ask({ last: lastFrom(0) })}>{t("said.upToNow")}</Button>
					</>
				)}
				{reading && (
					<>
						<span role="status" className="text-muted-foreground text-sm">{t(reading === "chat" ? "said.readingChat" : live || noCaptions ? "said.listening" : "said.reading")}</span>
						<Button type="button" variant="ghost" size="sm" onClick={stop}>{t("said.stop")}</Button>
					</>
				)}
			</div>
			{live && !read && !available && !needsKey && <p className="text-muted-foreground text-xs">{t("said.keyNote")} <SetUp /></p>}
			{error && !reading && (
				<p role="alert" className="text-destructive text-sm">
					{localizeErrorDetail(error, t)} {(needsKey || noCaptions) && !available && <SetUp />}
				</p>
			)}
			{read && <Lines key={read.transcript.origin === "chat" ? "chat" : "said"} transcript={read.transcript} disabled={disabled} onPick={onPick} />}
		</div>
	);
}

/** To the Setup tab, in a tab of its own: the project stays open. */
function SetUp() {
	const { t } = useI18n();
	return <a href="/?tab=accounts" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{t("said.setUp")}</a>;
}

/** The lines with their times: a click picks one, Shift (or Up to a line, on a touch screen) picks up to another. */
function Lines({ transcript, disabled, onPick }: { transcript: LinkTranscript; disabled: boolean; onPick: (range: Range) => void }) {
	const { t } = useI18n();
	const { cues, origin } = transcript;
	const [query, setQuery] = useState("");
	const searched = useDeferredValue(query);
	const index = useMemo(() => searchIndex(cues), [cues]);
	/** The lines to show: all, or those the search found. */
	const shown = useMemo(() => {
		if (!searched.trim()) return cues.map((_, line) => line);
		const { exact, similar } = searchWords(index, searched);
		return [...new Set((exact.length ? exact : similar).map(({ first }) => first))].sort((a, b) => a - b);
	}, [searched, index, cues]);
	const [picked, setPicked] = useState<{ from: number; to: number } | null>(null);
	/** On a touch screen, what Shift is: the next tap goes on to that line. */
	const [extending, setExtending] = useState(false);
	const [active, setActive] = useState(transcript.live ? shown.length - 1 : 0);
	const at = Math.max(0, Math.min(active, shown.length - 1));

	const guess = useCallback((row: number, width: number) => 8 + 20 * Math.max(1, Math.ceil(((cues[shown[row]]?.text.length ?? 0) * 7) / Math.max(80, (width || 440) - 88))), [cues, shown]);
	const list = useWindowedLines({ count: shown.length, guess, keep: at });
	const showRef = useRef(list.show);
	showRef.current = list.show;
	/** The line to be at once the list is drawn again: a stream's newest, or the one picked from a search. */
	const goTo = useRef<number | null>(transcript.live ? cues.length - 1 : null);
	useEffect(() => {
		if (goTo.current === null) return;
		const row = shown.indexOf(goTo.current);
		if (row < 0) return;
		goTo.current = null;
		setActive(row);
		showRef.current(row, "middle");
	}, [shown]);

	const pick = (line: number, extend: boolean) => {
		const next = extend && picked ? { from: Math.min(picked.from, line), to: Math.max(picked.to, line) } : { from: line, to: line };
		setPicked(next);
		setExtending(false);
		// Among its neighbours again, to pick on from there.
		if (query) {
			goTo.current = line;
			setQuery("");
		}
		const room = ROOM[origin];
		const round = (seconds: number) => Math.round(seconds * 10) / 10;
		const until = transcript.live || origin === "chat" ? transcript.coverage[0].end : Number.POSITIVE_INFINITY;
		onPick({ start: round(Math.max(transcript.live ? transcript.coverage[0].start : 0, cues[next.from].start - (origin === "chat" ? CHAT_LATE : room))), end: round(Math.min(until, cues[next.to].end + room)) });
	};
	const moveTo = (row: number) => {
		if (row < 0 || row >= shown.length) return;
		setActive(row);
		list.show(row);
		// Drawn by then, as `keep`.
		requestAnimationFrame(() => list.scroller.current?.querySelector<HTMLElement>(`[data-row="${row}"]`)?.focus({ preventScroll: true }));
	};

	if (!cues.length) return <p className="text-muted-foreground text-sm">{t(origin === "chat" ? "said.chatEven" : "said.nothing")}</p>;
	return (
		<div className="flex flex-col gap-1.5">
			{/* A handful of moments needs no search. */}
			{origin !== "chat" && (
				<div className="relative">
					<Search aria-hidden="true" className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 z-10 size-3.5 -translate-y-1/2" />
					<Input size="sm" className="pl-7 pointer-coarse:h-9" value={query} placeholder={t("moments.search")} aria-label={t("moments.search")} showClearIcon onClear={() => setQuery("")}
						onChange={(event) => { setQuery(event.target.value); setActive(0); }}
						onKeyDown={(event) => {
							// Enter would fetch what the form holds; Escape clears the search before it closes the dialog.
							if (event.key === "Enter") event.preventDefault();
							if (event.key === "Escape" && query) {
								event.stopPropagation();
								setQuery("");
							}
						}} />
				</div>
			)}
			{shown.length === 0 ? <p className="text-muted-foreground text-xs">{t("moments.noHit")}</p> : (
				<div ref={list.scroller} onScroll={list.onScroll} role="group" aria-label={t(origin === "chat" ? "said.chatMoments" : "said.lines")} className="h-52 overflow-y-auto rounded-md border" data-said-lines=""
					onKeyDown={(event) => {
						const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
						if (!step) return;
						event.preventDefault();
						moveTo(Math.max(0, Math.min(shown.length - 1, at + step)));
					}}>
					<div className="relative" style={{ height: list.height }}>
						{list.rows.map((row) => {
							const line = shown[row], isPicked = !!picked && line >= picked.from && line <= picked.to;
							return (
								<button key={line} type="button" data-row={row} disabled={disabled} tabIndex={row === at ? 0 : -1} aria-pressed={isPicked}
									style={{ top: list.top(row) }}
									className={cn("hover:bg-accent focus-visible:ring-ring absolute inset-x-0 flex gap-2 px-2 py-1 text-left text-sm leading-5 outline-none select-none focus-visible:ring-1 focus-visible:ring-inset", isPicked && "bg-primary/15 hover:bg-primary/20")}
									onClick={(event) => { setActive(row); pick(line, event.shiftKey || extending); }}>
									<span className="text-muted-foreground w-16 shrink-0 text-xs leading-5 tabular-nums">{formatTime(Math.floor(cues[line].start))}</span>
									<span className="min-w-0 break-words">
										{cues[line].people && <span className="text-muted-foreground text-xs">{t("said.people", { count: cues[line].people, times: cues[line].times ?? 1 })} </span>}
										{cues[line].text}
									</span>
								</button>
							);
						})}
					</div>
				</div>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<p className="text-muted-foreground text-xs">{t(origin === "chat" ? "said.chatHint" : picked && isCoarsePointer() ? "said.pickedTouch" : "said.pickHint")}{origin === "auto" && ` ${t("said.autoTimes")}`}</p>
				{picked && isCoarsePointer() && <Button type="button" variant={extending ? "secondary" : "outline"} size="sm" aria-pressed={extending} onClick={() => setExtending(!extending)}>{t("said.upTo")}</Button>}
			</div>
		</div>
	);
}
