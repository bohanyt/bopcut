import { useEffect, useState } from "react";

interface UseScrollPositionReturn {
	scrollLeft: number;
	viewportWidth: number;
}

interface SharedScroll {
	state: UseScrollPositionReturn;
	listeners: Set<() => void>;
	stop: () => void;
}

const NO_SCROLL: UseScrollPositionReturn = { scrollLeft: 0, viewportWidth: 0 };

/**
 * One scroll listener, one resize observer and one animation frame per scroller, however many
 * components read it: they all hear a frame's position together, so React commits it once.
 */
const shared = new WeakMap<HTMLElement, SharedScroll>();

function acquire(element: HTMLElement): SharedScroll {
	const existing = shared.get(element);
	if (existing) return existing;
	let frame: number | null = null;
	const entry: SharedScroll = {
		state: { scrollLeft: element.scrollLeft, viewportWidth: element.clientWidth },
		listeners: new Set(),
		stop: () => {
			element.removeEventListener("scroll", schedule);
			observer.disconnect();
			if (frame !== null) cancelAnimationFrame(frame);
			shared.delete(element);
		},
	};
	const read = () => {
		frame = null;
		const { scrollLeft, clientWidth: viewportWidth } = element;
		if (scrollLeft === entry.state.scrollLeft && viewportWidth === entry.state.viewportWidth) return;
		entry.state = { scrollLeft, viewportWidth };
		for (const listener of entry.listeners) listener();
	};
	function schedule() {
		frame ??= requestAnimationFrame(read);
	}
	const observer = new ResizeObserver(schedule);
	element.addEventListener("scroll", schedule, { passive: true });
	observer.observe(element);
	shared.set(element, entry);
	return entry;
}

export function useScrollPosition({
	scrollRef,
}: {
	scrollRef: React.RefObject<HTMLElement | null>;
}): UseScrollPositionReturn {
	const [state, setState] = useState(NO_SCROLL);

	useEffect(() => {
		const scrollElement = scrollRef.current;
		if (!scrollElement) return;
		const entry = acquire(scrollElement);
		const update = () => setState(entry.state);
		entry.listeners.add(update);
		update();
		return () => {
			entry.listeners.delete(update);
			if (entry.listeners.size === 0) entry.stop();
		};
	}, [scrollRef]);

	return state;
}
