// Per-item selection state for SelectableItem. Each item subscribes to its own flags (selected,
// highlighted, Tab stop), so a click, a new sort order or a new Tab stop draws only the items whose
// look changes instead of every item of a long list.

export const ITEM_SELECTED = 1;
export const ITEM_HIGHLIGHTED = 2;
export const ITEM_TAB_STOP = 4;

export type ItemStoreState = {
	selected: ReadonlySet<string>;
	highlightedId: string | null;
	tabStopId: string | null;
};

export type ItemStore = {
	subscribe: (listener: () => void) => () => void;
	/** The item's flags (ITEM_SELECTED | ITEM_HIGHLIGHTED | ITEM_TAB_STOP). */
	flagsOf: (id: string) => number;
	/** The items a windowed list keeps drawn even when they are scrolled away: the Tab stop and the highlighted item. */
	pinnedIds: () => string;
	/** The state the next render reads; listeners hear of it on `notify`. */
	set: (state: ItemStoreState) => void;
	notify: () => void;
};

export function createItemStore(initial: ItemStoreState): ItemStore {
	let state = initial;
	const listeners = new Set<() => void>();
	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		flagsOf: (id) =>
			(state.selected.has(id) ? ITEM_SELECTED : 0) |
			(state.highlightedId === id ? ITEM_HIGHLIGHTED : 0) |
			(state.tabStopId === id ? ITEM_TAB_STOP : 0),
		pinnedIds: () => [state.tabStopId, state.highlightedId].filter(Boolean).join("\n"),
		set: (next) => {
			state = next;
		},
		notify: () => {
			for (const listener of [...listeners]) listener();
		},
	};
}
