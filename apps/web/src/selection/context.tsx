"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { ItemStore } from "@/selection/item-store";

interface SelectionContextValue {
	selectedIds: string[];
	anchorId: string | null;
	highlightedId: string | null;
	isBoxSelecting: boolean;
	isSelected: (id: string) => boolean;
	clearSelection: () => void;
	handleItemClick: ({
		event,
		id,
	}: {
		event: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>;
		id: string;
	}) => void;
	handleItemMouseDown: ({
		event,
		id,
	}: {
		event: React.MouseEvent<HTMLDivElement>;
		id: string;
	}) => void;
	registerItem: (id: string, element: HTMLElement | null) => void;
	/** The item Tab stops on. */
	tabStopId: string | null;
	setActiveId: (id: string) => void;
	/** Moves to another item for an arrow, Home or End key; false when the key is not one of them. */
	handleItemNavigation: ({ event, id }: { event: React.KeyboardEvent<HTMLDivElement>; id: string }) => boolean;
}

export const SelectionContext = createContext<SelectionContextValue | null>(null);

/**
 * What a SelectableItem needs: handlers that never change and its own state through `store`, so the
 * selection changing does not draw every item again (SelectionContext changes with every click).
 */
export type SelectionItemContextValue = Pick<
	SelectionContextValue,
	"clearSelection" | "handleItemClick" | "handleItemMouseDown" | "registerItem" | "setActiveId" | "handleItemNavigation"
> & { store: ItemStore };

export const SelectionItemContext = createContext<SelectionItemContextValue | null>(null);

export function useSelectionItemContext() {
	const context = useContext(SelectionItemContext);
	if (!context) {
		throw new Error("useSelectionItemContext must be used within SelectableSurface");
	}
	return context;
}

/** The items a windowed list keeps drawn even when scrolled away (the Tab stop, the highlighted item). */
export function useSelectionPinnedIds(): string[] {
	const { store } = useSelectionItemContext();
	const pinned = useSyncExternalStore(store.subscribe, store.pinnedIds, store.pinnedIds);
	return pinned ? pinned.split("\n") : [];
}

export function useSelectionContext() {
	const context = useContext(SelectionContext);

	if (!context) {
		throw new Error("useSelectionContext must be used within SelectableSurface");
	}

	return context;
}

export function useSelection() {
	const { selectedIds, anchorId, highlightedId, isSelected, clearSelection } =
		useSelectionContext();

	return {
		selectedIds,
		anchorId,
		highlightedId,
		isSelected,
		clearSelection,
	};
}
