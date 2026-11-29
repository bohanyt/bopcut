"use client";

import { createContext, useContext } from "react";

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
