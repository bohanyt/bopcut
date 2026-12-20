"use client";

// Windowing for a long text whose rows differ in height (the words of a recording of hours): only the rows on
// screen, and a few around them, are drawn. A row's height is a guess until it is drawn, then measured; when one
// above the view turns out different, the view moves along, so the text being read stays where it is.
import { useLayoutEffect, useMemo, useRef, useState } from "react";

/** Rows drawn above and below the visible ones. */
const OVERSCAN = 8;
/** The height taken while the list has none yet (not laid out). */
const UNKNOWN_VIEW = 480;

/** Heights of rows, and where each starts. */
export class RowHeights {
	private readonly heights: Float64Array;
	private readonly tops: Float64Array;
	/** `tops` is right up to this row. */
	private known = 0;

	constructor(count: number, guess: (row: number) => number) {
		this.heights = Float64Array.from({ length: count }, (_, row) => guess(row));
		this.tops = new Float64Array(count + 1);
	}

	get count(): number {
		return this.heights.length;
	}

	/** Where `row` starts; the end of the list for `count`. */
	top(row: number): number {
		for (; this.known < row; this.known++) this.tops[this.known + 1] = this.tops[this.known] + this.heights[this.known];
		return this.tops[row];
	}

	height(row: number): number {
		return this.heights[row];
	}

	/** The row at `y` from the top of the list. */
	at(y: number): number {
		this.top(this.count);
		let low = 0;
		let high = this.count - 1;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (this.tops[middle] <= y) low = middle;
			else high = middle - 1;
		}
		return Math.max(0, low);
	}

	/** Takes measured heights; returns how much the rows above `row` grew. */
	measure(measured: Iterable<[row: number, height: number]>, row: number): { changed: boolean; above: number } {
		let changed = false;
		let above = 0;
		for (const [index, height] of measured) {
			const grew = height - this.heights[index];
			if (height <= 0 || Math.abs(grew) < 0.5) continue;
			this.heights[index] = height;
			this.known = Math.min(this.known, index);
			changed = true;
			if (index < row) above += grew;
		}
		return { changed, above };
	}
}

export type WindowedLines = {
	/** Goes on the element that scrolls. */
	scroller: React.RefObject<HTMLDivElement | null>;
	/** The whole list's height. */
	height: number;
	/** The rows to draw, in order. Each is placed at `top(row)` and marked `data-row={row}`. */
	rows: number[];
	top: (row: number) => number;
	/** Scrolls `row` into view: to the middle, or only as far as needed. */
	show: (row: number, where?: "middle" | "nearest") => void;
	onScroll: () => void;
};

/**
 * The rows of `count` to draw, updated as the list scrolls or changes size (nothing polls). `keep` stays drawn
 * when scrolled away (the row focus is on). `onPersonScroll`: scrolled by the person, not by `show`.
 */
export function useWindowedLines({ count, guess, keep, onPersonScroll }: {
	count: number;
	/** A row's height in a list this wide, before it is drawn. */
	guess: (row: number, width: number) => number;
	keep: number;
	onPersonScroll?: () => void;
}): WindowedLines {
	const scroller = useRef<HTMLDivElement | null>(null);
	/** Where the list was last scrolled to from here: any other place is the person's doing. */
	const put = useRef(0);
	/** Shown last: kept in place while the rows around it are measured. */
	const aim = useRef<{ row: number; where: "middle" | "nearest" } | null>(null);
	/** The row at the top as the width changed: it stays there once the heights are guessed again. */
	const kept = useRef<{ row: number; inside: number } | null>(null);
	const [view, setView] = useState({ top: 0, height: UNKNOWN_VIEW, width: 0 });
	const [, redraw] = useState(0);
	const heights = useMemo(() => new RowHeights(count, (row) => guess(row, view.width)), [count, guess, view.width]);
	const current = useRef(heights);

	const scrollTo = (y: number) => {
		const node = scroller.current;
		if (!node) return;
		node.scrollTop = y;
		const top = put.current = node.scrollTop;
		setView((old) => (old.top === top ? old : { ...old, top }));
	};
	const place = ({ row, where }: { row: number; where: "middle" | "nearest" }) => {
		const node = scroller.current;
		if (!node) return;
		const top = heights.top(row), height = heights.height(row), seen = node.clientHeight || UNKNOWN_VIEW;
		if (where === "middle") scrollTo(Math.max(0, top - Math.max(0, seen - height) / 2));
		else if (top < node.scrollTop) scrollTo(top);
		else if (top + height > node.scrollTop + seen) scrollTo(top + height - seen);
	};

	useLayoutEffect(() => {
		const node = scroller.current;
		if (!node) return;
		let width = -1;
		const read = () => {
			if (width >= 0 && node.clientWidth !== width && !aim.current) {
				const row = current.current.at(node.scrollTop);
				kept.current = { row, inside: node.scrollTop - current.current.top(row) };
			}
			width = node.clientWidth;
			const next = { top: node.scrollTop, height: node.clientHeight || UNKNOWN_VIEW, width };
			setView((old) => (old.height === next.height && old.width === next.width ? old : next));
		};
		read();
		const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(read);
		observer?.observe(node);
		return () => observer?.disconnect();
	}, []);

	// After each drawing: the real heights of what was drawn.
	useLayoutEffect(() => {
		const node = scroller.current;
		current.current = heights;
		if (!node) return;
		if (kept.current) {
			const { row, inside } = kept.current;
			kept.current = null;
			if (row < count) scrollTo(heights.top(row) + inside);
		}
		const measured = [...node.querySelectorAll<HTMLElement>("[data-row]")].map((row): [number, number] => [Number(row.dataset.row), row.offsetHeight]);
		const { changed, above } = heights.measure(measured, heights.at(node.scrollTop));
		if (aim.current && aim.current.row < count) place(aim.current);
		else if (above) scrollTo(node.scrollTop + above);
		if (changed) redraw((times) => times + 1);
	});

	const first = Math.max(0, heights.at(view.top) - OVERSCAN), last = Math.min(count - 1, heights.at(view.top + view.height) + OVERSCAN);
	const rows: number[] = [];
	if (keep >= 0 && keep < first && keep < count) rows.push(keep);
	for (let row = first; row <= last; row++) rows.push(row);
	if (keep > last && keep < count) rows.push(keep);

	return {
		scroller,
		height: heights.top(count),
		rows,
		top: (row) => heights.top(row),
		show: (row, where = "nearest") => {
			if (row < 0 || row >= count) return;
			aim.current = { row, where };
			place(aim.current);
		},
		onScroll: () => {
			const node = scroller.current;
			if (!node) return;
			if (Math.abs(node.scrollTop - put.current) > 2) {
				put.current = node.scrollTop;
				aim.current = null;
				onPersonScroll?.();
			}
			setView((old) => (old.top === node.scrollTop ? old : { ...old, top: node.scrollTop }));
		},
	};
}
