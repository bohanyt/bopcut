"use client";

// The words of a recording to read, search, hear and add (#1725). The source view beside it is the only player,
// and its In and Out are the selection: choosing words here sets them, I and O there choose words here.
import { Bookmark, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Pause, Play, Search } from "lucide-react";
import { memo, type PointerEvent as ReactPointerEvent, type ReactNode, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useWindowedLines } from "@/components/editor/panels/assets/views/windowed-lines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { onSource, useSourcePlayback, useSourceView } from "@/media/source-view";
import type { ClipMediaAsset } from "@/media/types";
import { type Moment, waitingMoments } from "@/candidates/moments";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { formatTime } from "@/retrieval/time";
import { wordInside } from "@/timeline/word-cuts";
import { isCoarsePointer } from "@/utils/platform";
import { cn } from "@/utils/ui";
import { type Row, rowAt, rowOfWord, rowsOf, wordLines } from "./lines";
import { MomentsList } from "./moments-list";
import { type Hit, searchIndex, searchWords } from "./search";
import { moveEnd, partOfWords, USUAL_LENGTH, type WordRange, wordsInPart } from "./selection";
import { keepPlace, placeIn, useFindMoments } from "./store";
import { isOnTimeline, momentAt, momentOf, type Span, useMoments } from "./use-moments";

const clock = (seconds: number) => formatTime(Math.floor(seconds));
const NO_HITS: { exact: Hit[]; similar: Hit[] } = { exact: [], similar: [] };

/** The word under the pointer, or the nearest on the line it is on; null outside the text. */
function wordAt(x: number, y: number): number | null {
	const under = document.elementFromPoint(x, y);
	const word = under?.closest<HTMLElement>("[data-word]");
	if (word) return Number(word.dataset.word);
	let nearest: { word: number; away: number } | null = null;
	for (const each of under?.closest("[data-row]")?.querySelectorAll<HTMLElement>("[data-word]") ?? []) {
		const box = each.getBoundingClientRect();
		const away = Math.max(box.left - x, 0, x - box.right) + Math.max(box.top - y, 0, y - box.bottom) * 4;
		if (!nearest || away < nearest.away) nearest = { word: Number(each.dataset.word), away };
	}
	return nearest?.word ?? null;
}

export function Transcript({ asset, words: stored, topSlot }: { asset: ClipMediaAsset; words: SourceWord[]; topSlot: ReactNode }) {
	const { t } = useI18n();
	const words = useMemo(() => (stored.every((word, i) => i === 0 || stored[i - 1].start <= word.start) ? stored : parseSourceWords(stored) ?? []), [stored]);
	const duration = Math.max(asset.duration ?? 0, words.at(-1)?.end ?? 0);
	const rows = useMemo(() => rowsOf(wordLines(words), duration), [words, duration]);
	const { moments, loaded, used, said, setSaid, add: addParts, keep, decide } = useMoments({ asset, duration, words });
	const view = useFindMoments((state) => state.view);

	// Which words are chosen: those between In and Out.
	const marks = useSourceView((state) => state.marks);
	const isOpen = useSourceView((state) => state.mediaId === asset.id);
	const range = useMemo(() => (isOpen ? wordsInPart(words, marks) : null), [isOpen, words, marks]);
	const part = isOpen && marks.in !== null && marks.out !== null ? { from: marks.in, to: marks.out } : null;

	const playing = useSourcePlayback((state) => state.playing), cannotPlay = useSourcePlayback((state) => state.failed);
	const heard = useSourcePlayback((state) => (state.playing && isOpen ? rowAt(rows, state.time + 0.05) : -1));

	/** The line the person is at. */
	const [active, setActive] = useState(() => rowAt(rows, useSourcePlayback.getState().time || placeIn(asset.id)));
	const at = Math.min(active, rows.length - 1);
	/** The words Shift extends from, while some are chosen. */
	const anchor = useRef<WordRange | null>(null);
	/** On a touch screen, what Shift is: the next tap extends. */
	const [extending, setExtending] = useState(false);
	/** The text follows what plays until the person scrolls. */
	const [follows, setFollows] = useState(true);

	const grid = useRef<HTMLDivElement>(null);
	const momentsBox = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLInputElement>(null);
	const guess = useCallback((index: number, width: number) => {
		const row = rows[index];
		if (row.kind === "quiet") return 28;
		let letters = 0;
		for (let i = row.first; i <= row.last; i++) letters += words[i].text.length + 1;
		// The time beside the text takes 64 px; a letter about 7.
		return 8 + 20 * Math.max(1, Math.ceil((letters * 7) / Math.max(80, (width || 300) - 64)));
	}, [rows, words]);
	const list = useWindowedLines({ count: rows.length, guess, keep: at, onPersonScroll: () => setFollows(false) });
	const { show } = list;
	const showRef = useRef(show);
	showRef.current = show;

	// ---- Searching
	const query = useFindMoments((state) => state.queries[asset.id] ?? "");
	const searched = useDeferredValue(query);
	const isSearching = searched.trim() !== "";
	const index = useMemo(() => (isSearching ? searchIndex(words) : null), [isSearching, words]);
	const found = useMemo(() => (index ? searchWords(index, searched) : NO_HITS), [index, searched]);
	const [withSimilar, setWithSimilar] = useState(false);
	const hits = useMemo(() => (found.exact.length === 0 ? found.similar
		: withSimilar ? [...found.exact, ...found.similar].sort((a, b) => a.first - b.first) : found.exact), [found, withSimilar]);
	const [hitAt, setHitAt] = useState(0);
	const hit = hits[hitAt] as Hit | undefined;
	const isHit = useMemo(() => {
		const flags = new Uint8Array(words.length);
		for (const { first, last } of hits) flags.fill(1, first, last + 1);
		return flags;
	}, [hits, words]);

	const goToHit = (next: number, from = hits) => {
		const target = from[next];
		if (!target) return;
		setHitAt(next);
		setFollows(false);
		const row = rowOfWord(rows, target.first);
		setActive(row);
		anchor.current = null;
		show(row, "middle");
		// The picture goes there too, without playing.
		onSource(asset.id, (controls) => { controls.pause(); controls.seek(words[target.first].start); });
	};
	const goToHitRef = useRef(goToHit);
	goToHitRef.current = goToHit;
	// A new search goes to the first hit from where the person was, not to the first in the recording.
	const from = useRef(0);
	const lastSearch = useRef("");
	useEffect(() => {
		if (searched === lastSearch.current) return;
		lastSearch.current = searched;
		if (!hits.length) return;
		const next = hits.findIndex(({ first }) => first >= from.current);
		goToHitRef.current(next < 0 ? 0 : next);
	}, [searched, hits]);
	const search = (text: string) => {
		if (!query) {
			const here = rows.slice(at).find((row) => row.kind === "line");
			from.current = here?.kind === "line" ? here.first : 0;
		}
		setWithSimilar(false);
		useFindMoments.setState(({ queries }) => ({ queries: { ...queries, [asset.id]: text } }));
	};
	const stepHit = (by: 1 | -1) => {
		if (hits.length) goToHit((hitAt + by + hits.length) % hits.length);
	};

	// ---- Choosing, hearing, adding
	const choose = (next: WordRange) => {
		useSourceView.getState().open(asset.id, { focus: false });
		useSourceView.getState().setMarks(partOfWords(words, next, duration));
		setSaid(null);
	};
	const unchoose = () => useSourceView.getState().setMarks({ in: null, out: null });
	const playFrom = (seconds: number) => {
		setFollows(true);
		onSource(asset.id, (controls) => { controls.seek(seconds); controls.play(); });
	};
	const playPart = () => {
		if (playing) return onSource(asset.id, (controls) => controls.pause());
		const row = rows[at];
		if (!part) return row && playFrom(row.start);
		onSource(asset.id, (controls) => controls.playRange?.(part.from, part.to));
	};
	/** From what is chosen, else from `here`, on to `next`. */
	const extendTo = (next: WordRange, here = next) => {
		const start = range ? anchor.current ?? range : here;
		anchor.current = start;
		choose({ first: Math.min(start.first, next.first), last: Math.max(start.last, next.last) });
	};
	const press = (index: number, word: number | null, extend: boolean) => {
		const row = rows[index];
		setActive(index);
		if (row.kind === "quiet") {
			if (extend) return;
			unchoose();
			playFrom(row.start);
			return;
		}
		if (extend) {
			extendTo(row);
			setExtending(false);
			return;
		}
		anchor.current = { first: row.first, last: row.last };
		choose(anchor.current);
		playFrom(word === null ? row.start : words[word].start);
	};
	const moveTo = (index: number, extend: boolean) => {
		const row = rows[index];
		if (!row) return;
		setActive(index);
		setFollows(false);
		show(index);
		if (row.kind === "quiet") {
			if (!extend) unchoose();
			return;
		}
		if (extend) {
			const here = rows[at];
			return extendTo(row, here.kind === "line" ? here : row);
		}
		anchor.current = { first: row.first, last: row.last };
		choose(anchor.current);
		onSource(asset.id, (controls) => controls.seek(row.start));
	};
	const nudge = (side: "start" | "end", by: 1 | -1) => {
		const next = range && moveEnd(words, range, side, by);
		if (!next) return;
		anchor.current = next;
		choose(next);
		const now = partOfWords(words, next, duration);
		// The second beside the end that moved is heard.
		onSource(asset.id, (controls) => (side === "start" ? controls.playRange?.(now.in, Math.min(now.out, now.in + 1)) : controls.playRange?.(Math.max(now.in, now.out - 1), now.out)));
	};
	/** The keys go on in the text, or in the moments where those are shown. */
	const focusText = () => (view === "moments" ? momentsBox.current?.querySelector<HTMLElement>("[data-moments-list]") : grid.current)?.focus({ preventScroll: true });
	const addSpans = (parts: Span[]) => {
		if (addParts(parts)) unchoose();
	};
	const add = () => {
		if (!part) return;
		addSpans([part]);
		// Ready for the next one, also after the button was pressed.
		focusText();
	};
	const keepPart = () => {
		if (!part) return;
		keep(part);
		unchoose();
		focusText();
	};
	const chosen = part ? momentOf(moments, part) : null;
	const playMoment = (moment: Moment) => {
		if (playing && chosen === moment) return onSource(asset.id, (controls) => controls.pause());
		// Its passage is chosen too, to move its ends before it is added; the text is there when the person goes back to it.
		useSourceView.getState().open(asset.id, { focus: false });
		useSourceView.getState().setMarks({ in: moment.start, out: moment.end });
		setSaid(null);
		anchor.current = null;
		const row = rowAt(rows, moment.start + 0.05);
		setActive(row);
		show(row, "middle");
		onSource(asset.id, (controls) => controls.playRange?.(moment.start, moment.end));
	};

	// ---- Dragging over words, or one end of the selection
	const dragged = useRef(false);
	const stopDrag = useRef<(() => void) | null>(null);
	useEffect(() => () => stopDrag.current?.(), []);
	const chooseRef = useRef(choose);
	chooseRef.current = choose;
	/** Words from `fixed` to the pointer are chosen as it moves; at the edges the text scrolls. */
	const drag = (event: ReactPointerEvent, fixed: number, offsetY = 0) => {
		stopDrag.current?.();
		dragged.current = false;
		const id = event.pointerId, startX = event.clientX, startY = event.clientY;
		let x = startX, y = startY, frame = 0, last = fixed;
		const take = () => {
			const word = wordAt(x, y + offsetY);
			if (word === null || word === last) return;
			last = word;
			anchor.current = { first: fixed, last: fixed };
			chooseRef.current({ first: Math.min(fixed, word), last: Math.max(fixed, word) });
		};
		const scroll = () => {
			frame = 0;
			const box = list.scroller.current?.getBoundingClientRect();
			const by = !box || !dragged.current ? 0 : y < box.top + 24 ? -12 : y > box.bottom - 24 ? 12 : 0;
			if (!by) return;
			list.scroller.current?.scrollBy(0, by);
			take();
			frame = requestAnimationFrame(scroll);
		};
		const move = (next: PointerEvent) => {
			if (next.pointerId !== id) return;
			x = next.clientX;
			y = next.clientY;
			if (!dragged.current && Math.hypot(x - startX, y - startY) < 4) return;
			dragged.current = true;
			take();
			if (!frame) frame = requestAnimationFrame(scroll);
		};
		const end = (next: PointerEvent) => {
			if (next.pointerId === id) stopDrag.current?.();
		};
		stopDrag.current = () => {
			cancelAnimationFrame(frame);
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", end);
			window.removeEventListener("pointercancel", end);
			stopDrag.current = null;
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", end);
		window.addEventListener("pointercancel", end);
	};
	const onGrip = (event: ReactPointerEvent<HTMLElement>, side: "start" | "end") => {
		if (!range) return;
		event.preventDefault();
		event.stopPropagation();
		// The finger is on the grip below the word: the word above it is meant.
		const box = event.currentTarget.parentElement?.getBoundingClientRect();
		drag(event, side === "start" ? range.last : range.first, box ? (box.top + box.bottom) / 2 - event.clientY : 0);
	};
	const onGripRef = useRef(onGrip);
	onGripRef.current = onGrip;
	const gripDown = useCallback((event: ReactPointerEvent<HTMLElement>, side: "start" | "end") => onGripRef.current(event, side), []);

	const onClick = (event: React.MouseEvent) => {
		// A finger's target around an end of the selection covers words beside it: a tap there means the word under it.
		const target = (event.target as Element).closest("[data-grip]")
			? document.elementsFromPoint(event.clientX, event.clientY).find((each) => !each.closest("[data-grip]")) ?? (event.target as Element)
			: (event.target as Element);
		const line = target.closest<HTMLElement>("[data-row]");
		// A drag ends in a click too.
		if (!line || dragged.current) {
			dragged.current = false;
			return;
		}
		const word = target.closest<HTMLElement>("[data-word]");
		press(Number(line.dataset.row), word ? Number(word.dataset.word) : null, event.shiftKey || extending);
	};

	const onKeyDown = (event: React.KeyboardEvent) => {
		const { key, shiftKey: shift, altKey: alt } = event, ctrl = event.ctrlKey || event.metaKey;
		const run = (): boolean => {
			if (ctrl && shift && (key === "ArrowLeft" || key === "ArrowRight")) return nudge("end", key === "ArrowLeft" ? -1 : 1), true;
			if (alt && shift && (key === "ArrowLeft" || key === "ArrowRight")) return nudge("start", key === "ArrowLeft" ? -1 : 1), true;
			if (alt && !shift && !ctrl && (key === "ArrowUp" || key === "ArrowDown")) return stepHit(key === "ArrowUp" ? -1 : 1), true;
			// Nothing to cut or delete here, and the clips on the timeline are not meant.
			if (ctrl && !shift && !alt && key.toLowerCase() === "x") return true;
			if (ctrl || alt) return false;
			switch (key) {
				case "ArrowUp": moveTo(Math.max(0, at - 1), shift); return true;
				case "ArrowDown": moveTo(Math.min(rows.length - 1, at + 1), shift); return true;
				case "Home": moveTo(0, false); return true;
				case "End": moveTo(rows.length - 1, false); return true;
				case " ": playPart(); return true;
				case "Enter": if (shift) keepPart(); else add(); return true;
				case "Delete":
				case "Backspace": return true;
				case "Escape":
					if (extending) setExtending(false);
					else if (marks.in !== null || marks.out !== null) unchoose();
					else useSourceView.getState().close();
					return true;
				default: return false;
			}
		};
		if (run()) event.preventDefault();
	};
	const onFieldKeyDown = (event: React.KeyboardEvent) => {
		if (event.nativeEvent.isComposing) return;
		if (event.key === "Enter") stepHit(event.shiftKey ? -1 : 1);
		else if (event.key === "ArrowDown") grid.current?.focus({ preventScroll: true });
		else if (event.key === "Escape" && query) search("");
		else if (event.key === "Escape") grid.current?.focus({ preventScroll: true });
		else return;
		event.preventDefault();
	};

	// ---- Where the person is
	// The line heard stays in view.
	useEffect(() => {
		if (heard >= 0 && follows) showRef.current(heard);
	}, [heard, follows]);
	// Opened: at the place left, or where the recording already is; the picture goes there too.
	const opened = useRef(false);
	useEffect(() => {
		if (opened.current) return;
		opened.current = true;
		showRef.current(active, "middle");
		const row = rows[active];
		if (row && active > 0 && useSourcePlayback.getState().time === 0) onSource(asset.id, (controls) => { if (controls.time() === 0) controls.seek(row.start); });
		// A keyboard starts in the search; on a touch screen that would open its keyboard over the text.
		if (isCoarsePointer()) grid.current?.focus({ preventScroll: true });
		else field.current?.focus({ preventScroll: true });
	}, [active, rows, asset.id]);
	const place = useRef(0);
	place.current = rows[at]?.start ?? 0;
	useEffect(() => {
		const keep = () => keepPlace(asset.id, place.current);
		useFindMoments.setState({ reading: asset.id });
		window.addEventListener("pagehide", keep);
		return () => {
			window.removeEventListener("pagehide", keep);
			keep();
			useFindMoments.setState({ reading: null });
		};
	}, [asset.id]);

	// What a screen reader hears: the selection once the keys rest.
	const seconds = part ? Math.round(part.to - part.from) : 0;
	const chosenText = part ? t("moments.chosen", { seconds, from: formatTime(part.from), to: formatTime(part.to) }) : "";
	const [announced, setAnnounced] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setAnnounced(chosenText), 600);
		return () => clearTimeout(timer);
	}, [chosenText]);
	// Moments that came while the person reads: said, never shown by moving the text.
	const waiting = waitingMoments({ moments });
	const [news, setNews] = useState("");
	const before = useRef<number | null>(null);
	useEffect(() => {
		if (!loaded) return;
		if (before.current !== null && waiting > before.current) setNews(t("moments.fromAi", { count: waiting }));
		before.current = waiting;
	}, [loaded, waiting, t]);

	const cut = part && range ? { start: wordInside(words, part.from), end: wordInside(words, part.to) } : null;
	const onlySimilar = isSearching && found.exact.length === 0 && found.similar.length > 0;
	const rowId = (index: number) => `moment-row-${index}`;
	/** After a click on a button the keys are the text's again (Enter adds); so are they when the button goes with its click. */
	const backToText = (event: React.MouseEvent) => {
		const button = (event.target as Element).closest<HTMLElement>("[data-to-text]");
		if (button && (event.detail > 0 || button.dataset.toText === "always")) focusText();
	};

	return (
		<div
			className="flex h-full min-h-0 flex-col"
			onClick={backToText}
			onKeyDown={(event) => {
				if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
					event.preventDefault();
					// The search is of the words: from the moments it goes there.
					flushSync(() => useFindMoments.setState({ view: "words" }));
					field.current?.focus();
					field.current?.select();
				}
			}}
		>
			<div className="flex shrink-0 flex-col gap-1.5 border-b p-2">
				{topSlot}
				<ViewSwitch count={moments.filter(({ state }) => state !== "rejected").length} />
				<div className={cn("flex items-center gap-1", view === "moments" && "hidden")}>
					<div className="relative min-w-0 flex-1">
						<Search aria-hidden="true" className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 z-10 size-3.5 -translate-y-1/2" />
						<Input
							ref={field}
							size="sm"
							className="pl-7 pointer-coarse:h-9"
							value={query}
							placeholder={t("moments.search")}
							aria-label={t("moments.search")}
							showClearIcon
							onClear={() => search("")}
							onChange={(event) => search(event.target.value)}
							onKeyDown={onFieldKeyDown}
						/>
					</div>
					{isSearching && hits.length > 0 && (
						<>
							<span className="text-muted-foreground shrink-0 text-xs tabular-nums" data-hit-count="">{t("moments.hitOf", { at: hitAt + 1, count: hits.length })}</span>
							<Button variant="ghost" size="icon" className="size-7 shrink-0 pointer-coarse:size-9" aria-label={t("moments.previousHit")} title={t("moments.previousHit")} data-to-text="" onClick={() => stepHit(-1)}><ChevronUp className="size-4" /></Button>
							<Button variant="ghost" size="icon" className="size-7 shrink-0 pointer-coarse:size-9" aria-label={t("moments.nextHit")} title={t("moments.nextHit")} data-to-text="" onClick={() => stepHit(1)}><ChevronDown className="size-4" /></Button>
						</>
					)}
				</div>
				{view === "words" && onlySimilar && <p className="text-muted-foreground text-xs">{t("moments.onlySimilar")}</p>}
				{view === "words" && found.exact.length > 0 && found.similar.length > 0 && !withSimilar && (
					<Button variant="outline" size="sm" className="h-6 self-start px-2 text-xs pointer-coarse:h-9" data-similar="" data-to-text="always" onClick={() => {
						const all = [...found.exact, ...found.similar].sort((a, b) => a.first - b.first);
						setWithSimilar(true);
						setHitAt(hit ? Math.max(0, all.indexOf(hit)) : 0);
					}}>
						{t("moments.similar", { count: found.similar.length })}
					</Button>
				)}
				{view === "words" && isSearching && hits.length === 0 && <p className="text-muted-foreground text-xs" data-no-hit="">{t("moments.noHit")}</p>}
			</div>
			<div className="relative min-h-0 flex-1">
				<div
					ref={(node) => { list.scroller.current = node; grid.current = node; }}
					// biome-ignore lint/a11y/useSemanticElements: only the lines on screen are drawn, so it cannot be a table.
					role="grid"
					tabIndex={0}
					aria-label={t("moments.words", { name: asset.name })}
					aria-multiselectable="true"
					aria-rowcount={rows.length}
					aria-activedescendant={rows.length ? rowId(at) : undefined}
					data-control-keys="lines"
					data-moments-text=""
					// Behind the moments it keeps its place, unseen and out of reach.
					className={cn("focus-visible:ring-ring/60 group/text size-full cursor-text overflow-y-auto outline-none select-none focus-visible:ring-1 focus-visible:ring-inset", view === "moments" && "invisible")}
					onScroll={list.onScroll}
					onClick={onClick}
					onKeyDown={onKeyDown}
					onPointerDown={(event) => {
						dragged.current = false;
						// A finger scrolls; the mouse chooses words.
						if (event.pointerType === "touch" || event.button !== 0 || event.shiftKey) return;
						const word = (event.target as Element).closest<HTMLElement>("[data-word]");
						if (word) drag(event, Number(word.dataset.word));
					}}
				>
					<div role="presentation" className="relative" style={{ height: list.height }}>
						{list.rows.map((index) => {
							const row = rows[index];
							const isLine = row.kind === "line";
							const moment = momentAt(moments, row);
							return (
								<TextRow
									key={index}
									id={rowId(index)}
									index={index}
									row={row}
									words={words}
									top={list.top(index)}
									isActive={index === at}
									isHeard={index === heard}
									isUsed={isLine && isOnTimeline(used, row)}
									usedLabel={t("moments.onTimeline")}
									momentName={moment ? `${t(moment.by === "agent" ? "moments.ai" : "moments.you")} · ${moment.title}` : ""}
									isMomentStart={!!moment && (index === 0 || momentAt(moments, rows[index - 1]) !== moment)}
									quietLabel={isLine ? "" : t("moments.quiet", { time: clock(row.end - row.start) })}
									selectedFrom={isLine && range && range.first <= row.last && range.last >= row.first ? Math.max(range.first, row.first) : -1}
									selectedTo={isLine && range && range.first <= row.last && range.last >= row.first ? Math.min(range.last, row.last) : -1}
									isFirst={isLine && !!range && range.first >= row.first && range.first <= row.last}
									isLast={isLine && !!range && range.last >= row.first && range.last <= row.last}
									isHit={isHit}
									hitFrom={isLine && hit && hit.first <= row.last && hit.last >= row.first ? hit.first : -1}
									hitTo={isLine && hit && hit.first <= row.last && hit.last >= row.first ? hit.last : -1}
									onGrip={gripDown}
								/>
							);
						})}
					</div>
				</div>
				{view === "moments" && (
					<div ref={momentsBox} className="absolute inset-0">
						<MomentsList asset={asset} duration={duration} moments={moments} used={used} chosen={chosen?.id ?? null} playing={playing} onPlay={playMoment}
							onAdd={(picked) => addSpans(picked.map(({ start, end }) => ({ from: start, to: end })))} onDecide={(decision) => void decide(decision)} />
					</div>
				)}
				{view === "words" && heard >= 0 && !follows && (
					<Button variant="secondary" size="sm" className="absolute bottom-2 left-1/2 h-7 -translate-x-1/2 text-xs shadow-md pointer-coarse:h-9" data-follow="" data-to-text="always" onClick={() => setFollows(true)}>
						{t("moments.follow")}
					</Button>
				)}
			</div>
			{part ? (
				<div data-passage="" data-to-text="" className="flex shrink-0 flex-col gap-1.5 border-t p-2">
					<p className="text-xs">
						<span className="tabular-nums">{t("moments.part", { from: formatTime(part.from), to: formatTime(part.to), seconds })}</span>
						{seconds < USUAL_LENGTH.from && <span className="text-muted-foreground"> · {t("moments.shorter", { seconds: USUAL_LENGTH.from })}</span>}
						{seconds > USUAL_LENGTH.to && <span className="text-muted-foreground"> · {t("moments.longer", { seconds: USUAL_LENGTH.to })}</span>}
					</p>
					{range && cut && (cut.start || cut.end) && (
						<p className="flex flex-wrap items-center gap-1.5 text-xs" data-cut-word="">
							{cut.start && t("timeline.cutInsideWordStart", { word: cut.start.text })} {cut.end && t("timeline.cutInsideWordEnd", { word: cut.end.text })}
							<Button variant="outline" size="sm" className="h-6 px-2 text-xs pointer-coarse:h-9" data-to-text="always" onClick={() => choose(withWords(words, range, cut))}>{t("moments.wholeWord")}</Button>
						</p>
					)}
					<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
						<Button variant="outline" size="icon" className="size-7 pointer-coarse:size-9" disabled={cannotPlay} aria-label={t(playing ? "preview.pause" : "preview.play")} title={t(playing ? "preview.pause" : "preview.play")} onClick={playPart}>
							{playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
						</Button>
						{(["start", "end"] as const).map((side) => (
							<span key={side} className="text-muted-foreground flex items-center text-xs">
								{t(side === "start" ? "moments.start" : "moments.end")}
								{([-1, 1] as const).map((by) => {
									const label = t(side === "start" ? (by < 0 ? "moments.startEarlier" : "moments.startLater") : by < 0 ? "moments.endEarlier" : "moments.endLater");
									return (
										<Button key={by} variant="ghost" size="icon" className="size-6 pointer-coarse:size-9" data-nudge={`${side}${by}`} disabled={!range || !moveEnd(words, range, side, by)} aria-label={label} title={label} onClick={() => nudge(side, by)}>
											{by < 0 ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
										</Button>
									);
								})}
							</span>
						))}
					</div>
					<div className="flex gap-1.5">
						<Button variant={extending ? "secondary" : "outline"} size="sm" className={cn("hidden h-10 px-2 text-xs", view === "words" && "pointer-coarse:inline-flex")} aria-pressed={extending} data-extend="" onClick={() => setExtending(!extending)}>
							{t("moments.more")}
						</Button>
						<Button size="sm" className="min-w-0 flex-1 pointer-coarse:h-10" data-add-passage="" onClick={add}>{t("moments.add")}</Button>
						{(!chosen || chosen.by === "agent" || chosen.start !== part.from || chosen.end !== part.to) && (
							<Button variant="outline" size="sm" className="shrink-0 px-2 pointer-coarse:h-10" data-keep="" aria-label={t("moments.keep")} title="Shift+Enter" onClick={keepPart}>
								{/* On a phone three buttons share the row. */}
								<Bookmark aria-hidden="true" className="hidden size-4 pointer-coarse:block" />
								<span className="pointer-coarse:hidden">{t("moments.keep")}</span>
							</Button>
						)}
					</div>
					{said && <p className="text-xs">{said}</p>}
				</div>
			) : said && (
				<p className="text-muted-foreground shrink-0 border-t p-2 text-xs" data-added="">{said}</p>
			)}
			<span role="status" aria-live="polite" className="sr-only">
				{said ?? (announced || (isSearching ? (hits.length ? t("moments.hits", { count: hits.length }) : t("moments.noHit")) : ""))}
			</span>
			<span role="status" aria-live="polite" className="sr-only" data-moments-news="">{news}</span>
		</div>
	);
}

/** All the words, or only the moments. */
export function ViewSwitch({ count }: { count: number }) {
	const { t } = useI18n();
	const view = useFindMoments((state) => state.view);
	return (
		<div role="group" aria-label={t("moments.show")} className="bg-muted/50 flex rounded-md p-0.5">
			{(["words", "moments"] as const).map((each) => (
				<Button key={each} variant={view === each ? "secondary" : "ghost"} size="sm" className="h-6 min-w-0 flex-1 px-2 text-xs pointer-coarse:h-9" aria-pressed={view === each} data-view={each} onClick={() => useFindMoments.setState({ view: each })}>
					{each === "words" ? t("moments.allWords") : t("moments.moments", { count })}
				</Button>
			))}
		</div>
	);
}

/** The range with the words its ends cut into. */
function withWords(words: readonly SourceWord[], range: WordRange, cut: { start: SourceWord | null; end: SourceWord | null }): WordRange {
	return {
		first: cut.start ? Math.min(range.first, words.indexOf(cut.start)) : range.first,
		last: cut.end ? Math.max(range.last, words.indexOf(cut.end)) : range.last,
	};
}

const TextRow = memo(function TextRow({ id, index, row, words, top, isActive, isHeard, isUsed, usedLabel, momentName, isMomentStart, quietLabel, selectedFrom, selectedTo, isFirst, isLast, isHit, hitFrom, hitTo, onGrip }: {
	id: string; index: number; row: Row; words: readonly SourceWord[]; top: number;
	isActive: boolean; isHeard: boolean; isUsed: boolean; usedLabel: string; quietLabel: string;
	/** Whose moment the line is in and what it is called, or "". Tinted only: a moment that comes moves no text. */
	momentName: string; isMomentStart: boolean;
	/** The chosen words on this line, or -1. */
	selectedFrom: number; selectedTo: number;
	/** The selection starts, or ends, on this line. */
	isFirst: boolean; isLast: boolean;
	isHit: Uint8Array;
	/** The hit the person is at, or -1. */
	hitFrom: number; hitTo: number;
	onGrip: (event: ReactPointerEvent<HTMLElement>, side: "start" | "end") => void;
}) {
	const spans: ReactNode[] = [];
	if (row.kind === "line") {
		for (let i = row.first; i <= row.last; i++) {
			const isSelected = i >= selectedFrom && i <= selectedTo, isCurrent = i >= hitFrom && i <= hitTo;
			const grip = isSelected && ((isFirst && i === selectedFrom && "start") || (isLast && i === selectedTo && "end"));
			spans.push(
				<span
					key={i}
					data-word={i}
					className={cn(
						"relative",
						isHit[i] && "bg-amber-400/35",
						isSelected && "bg-primary/30",
						isCurrent && "underline decoration-amber-500 decoration-2 underline-offset-2",
					)}
				>
					{words[i].text}{" "}
					{isFirst && isLast && selectedFrom === selectedTo && i === selectedFrom
						? <><Grip side="start" onGrip={onGrip} /><Grip side="end" onGrip={onGrip} /></>
						: grip && <Grip side={grip} onGrip={onGrip} />}
				</span>,
			);
		}
	}
	return (
		// biome-ignore lint/a11y/useSemanticElements: see the grid.
		// biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names the active row.
		<div
			id={id}
			role="row"
			aria-rowindex={index + 1}
			aria-selected={selectedFrom >= 0}
			data-row={index}
			data-active={isActive || undefined}
			data-in-moment={momentName ? (isMomentStart ? "start" : "inside") : undefined}
			title={momentName || undefined}
			className={cn(
				"absolute inset-x-0 flex gap-2 border-l-2 border-transparent py-1 pr-2 pl-1.5 text-sm leading-5",
				momentName && "bg-violet-500/10",
				isUsed && "border-l-emerald-500/70",
				isHeard && "bg-accent/60 border-l-primary",
				isActive && "group-focus-visible/text:outline-ring group-focus-visible/text:outline-1 group-focus-visible/text:-outline-offset-1 group-focus-visible/text:outline-dashed",
			)}
			style={{ top }}
		>
			{/* biome-ignore lint/a11y/useSemanticElements: see the grid. */}
			{/* biome-ignore lint/a11y/useFocusableInteractive: see the row. */}
			<span role="gridcell" className={cn("text-muted-foreground w-12 shrink-0 text-right text-xs leading-5 tabular-nums", isMomentStart && "font-semibold text-violet-600 dark:text-violet-300")}>{clock(row.start)}</span>
			{/* biome-ignore lint/a11y/useSemanticElements: see the grid. */}
			{/* biome-ignore lint/a11y/useFocusableInteractive: see the row. */}
			<span role="gridcell" className={cn("min-w-0 flex-1 wrap-break-word", row.kind === "quiet" && "text-muted-foreground text-xs leading-5 italic")}>
				{isMomentStart && <span className="sr-only">{momentName}: </span>}
				{row.kind === "quiet" ? quietLabel : spans}
				{isUsed && <span className="sr-only">{usedLabel}</span>}
			</span>
		</div>
	);
});

/** On a touch screen, one end of the selection to drag. */
function Grip({ side, onGrip }: { side: "start" | "end"; onGrip: (event: ReactPointerEvent<HTMLElement>, side: "start" | "end") => void }) {
	return (
		<span
			aria-hidden="true"
			data-grip={side}
			className={cn("absolute top-1/2 z-10 hidden size-11 touch-none pointer-coarse:block", side === "start" ? "-left-5.5" : "-right-5.5")}
			onPointerDown={(event) => onGrip(event, side)}
		>
			<span className="bg-primary absolute top-2.5 left-1/2 size-3.5 -translate-x-1/2 rounded-full shadow" />
		</span>
	);
}
