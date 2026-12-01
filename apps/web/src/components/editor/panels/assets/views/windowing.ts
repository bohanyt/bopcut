"use client";

// Windowing for long lists and grids of same-size items (a media bin with hundreds of files): only the
// rows on screen, and a few around them, are drawn. The rest are an empty, correctly sized space, so
// the scroll bar and positions stay as if every item were drawn.
import { useLayoutEffect, useRef, useState } from "react";

/** Lists with at least this many items are windowed; shorter ones draw every item. */
export const WINDOW_FROM = 80;
/** Rows drawn above and below the visible ones. */
export const WINDOW_OVERSCAN = 3;

/** How many columns a CSS grid of `repeat(auto-fill, itemWidth)` with this gap has at this width. */
export function gridColumns(width: number, itemWidth: number, gap: number): number {
	return Math.max(1, Math.floor((width + gap) / (itemWidth + gap)));
}

/**
 * The rows to draw: those inside the window, plus `overscan` on each side. `top` is the window's top
 * edge measured from the top of the list (negative while the list starts below it).
 */
export function visibleRows({ top, height, rowHeight, rows, overscan = WINDOW_OVERSCAN }: {
	top: number; height: number; rowHeight: number; rows: number; overscan?: number;
}): { first: number; last: number } {
	if (rows <= 0) return { first: 0, last: -1 };
	const first = Math.min(rows - 1, Math.max(0, Math.floor(top / rowHeight) - overscan));
	const last = Math.min(rows - 1, Math.max(first, Math.ceil((top + height) / rowHeight) - 1 + overscan));
	return { first, last };
}

function scrollParent(node: HTMLElement): HTMLElement | null {
	for (let element = node.parentElement; element; element = element.parentElement) {
		const { overflowY } = getComputedStyle(element);
		if (overflowY === "auto" || overflowY === "scroll") return element;
	}
	return null;
}

function remPx(): number {
	return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}

export type WindowedLayout = {
	listRef: React.RefObject<HTMLDivElement | null>;
	columns: number;
	/** A row's height including the gap below it, in pixels. */
	rowHeight: number;
	first: number;
	last: number;
	/** The item width (grid) and the gap, in pixels. */
	itemWidth: number;
	gap: number;
};

/**
 * The rows of `count` items to draw for the list `listRef` is put on, updated as its scroll container
 * scrolls or resizes (no polling). `itemWidthRem` makes it a grid; without it, one item per row. Rows
 * are measured from the first item drawn (an element with `data-window-item`).
 */
export function useWindowedItems({ count, itemWidthRem, gapRem }: { count: number; itemWidthRem?: number; gapRem: number }): WindowedLayout {
	const listRef = useRef<HTMLDivElement | null>(null);
	const [unit, setUnit] = useState(16);
	const itemWidth = (itemWidthRem ?? 0) * unit;
	const gap = gapRem * unit;
	const [rowHeight, setRowHeight] = useState(() => (itemWidthRem ? itemWidth + 24 : 32) + gap);
	const [range, setRange] = useState({ columns: 1, first: 0, last: 10 });
	const rowHeightRef = useRef(rowHeight);
	rowHeightRef.current = rowHeight;

	useLayoutEffect(() => {
		setUnit(remPx());
	}, []);

	// The real row height, once an item is drawn (and whenever it changes).
	useLayoutEffect(() => {
		const item = listRef.current?.querySelector<HTMLElement>("[data-window-item]");
		if (!item) return;
		const measured = item.offsetHeight + gap;
		if (measured > gap && Math.abs(measured - rowHeight) > 0.5) setRowHeight(measured);
	});

	useLayoutEffect(() => {
		const list = listRef.current;
		if (!list) return;
		const scroller = scrollParent(list);
		let frame = 0;
		const update = () => {
			frame = 0;
			const columns = itemWidthRem ? gridColumns(list.clientWidth, itemWidth, gap) : 1;
			const listTop = list.getBoundingClientRect().top;
			const view = scroller?.getBoundingClientRect() ?? { top: 0, height: window.innerHeight };
			const rows = Math.ceil(count / columns);
			const { first, last } = visibleRows({ top: view.top - listTop, height: view.height, rowHeight: rowHeightRef.current, rows });
			setRange((old) => (old.columns === columns && old.first === first && old.last === last ? old : { columns, first, last }));
		};
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		update();
		const target: HTMLElement | Window = scroller ?? window;
		target.addEventListener("scroll", schedule, { passive: true });
		const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
		observer?.observe(list);
		if (scroller) observer?.observe(scroller);
		return () => {
			if (frame) cancelAnimationFrame(frame);
			target.removeEventListener("scroll", schedule);
			observer?.disconnect();
		};
	}, [count, itemWidthRem, itemWidth, gap, rowHeight]);

	return { listRef, ...range, rowHeight, itemWidth, gap };
}
