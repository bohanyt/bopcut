"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SelectionBox } from "@/selection/selection-box";
import { SelectionContext, SelectionItemContext } from "@/selection/context";
import { createItemStore } from "@/selection/item-store";
import { SELECTABLE_ITEM_ATTRIBUTE } from "@/selection/attributes";
import { resolveElementIntersections } from "@/selection/hit-testing";
import {
	applyBoxSelection,
	clearSelection,
	isSelected as getIsSelected,
	pruneSelection,
	replaceSelection,
	selectRange,
	toggleSelection,
} from "@/selection/state";
import type {
	SelectableSurfaceProps,
	SelectionState,
} from "@/selection/types";
import { useBoxSelect } from "@/selection/hooks/use-box-select";
import { cn } from "@/utils/ui";

export function SelectableSurface({
	orderedIds,
	children,
	className,
	ariaLabel = "Selectable items",
	revealId = null,
	onRevealComplete,
	onSelectionChange,
}: SelectableSurfaceProps) {
	const [selectionState, setSelectionState] = useState<SelectionState>(() =>
		clearSelection(),
	);
	const [highlightedId, setHighlightedId] = useState<string | null>(null);
	// The one item Tab stops on: the last one focused, else the selection's anchor, else the first.
	const [activeId, setActiveId] = useState<string | null>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const itemElementsRef = useRef<Map<string, HTMLElement>>(new Map());
	// Read by the item handlers when they run, so a new item or a new order does not change the
	// context: memoized items are then not drawn again (a large media bin, while files import).
	const orderedIdsRef = useRef(orderedIds);
	useLayoutEffect(() => {
		orderedIdsRef.current = orderedIds;
	}, [orderedIds]);

	// An item to focus or scroll to that a windowed list had not drawn yet: done once it registers.
	const pendingRef = useRef<{ id: string; focus: boolean } | null>(null);
	const registerItem = useCallback(
		(id: string, element: HTMLElement | null) => {
			if (element) {
				itemElementsRef.current.set(id, element);
				const pending = pendingRef.current;
				if (pending?.id === id) {
					pendingRef.current = null;
					if (pending.focus) element.focus();
					else element.scrollIntoView({ block: "center" });
				}
			} else {
				itemElementsRef.current.delete(id);
			}
		},
		[],
	);

	const getSelectableElements = useCallback(() => {
		return itemElementsRef.current;
	}, []);

	const getItemElement = useCallback((id: string) => {
		return itemElementsRef.current.get(id) ?? null;
	}, []);
	const shouldStartSelection = useCallback(
		(event: React.MouseEvent<Element>) => {
			return !(
				event.target instanceof Element &&
				event.target.closest(`[${SELECTABLE_ITEM_ATTRIBUTE}='true']`)
			);
		},
		[],
	);
	const resolveIntersections = useCallback(
		({
			startPos,
			currentPos,
		}: {
			startPos: { x: number; y: number };
			currentPos: { x: number; y: number };
		}) => {
			return resolveElementIntersections({
				startPos,
				currentPos,
				elements: getSelectableElements(),
			});
		},
		[getSelectableElements],
	);

	const clearSelectionState = useCallback(() => {
		setSelectionState(clearSelection());
	}, []);

	const selectedIdSet = useMemo(
		() => new Set(selectionState.selectedIds),
		[selectionState.selectedIds],
	);

	const isSelected = useCallback(
		(id: string) => selectedIdSet.has(id),
		[selectedIdSet],
	);

	const handleItemClick = useCallback(
		({
			event,
			id,
		}: {
			event:
				| React.MouseEvent<HTMLDivElement>
				| React.KeyboardEvent<HTMLDivElement>;
			id: string;
		}) => {
			const orderedIds = orderedIdsRef.current;
			setSelectionState((state) => {
				const isToggleSelection = event.ctrlKey || event.metaKey;

				if (event.shiftKey) {
					return selectRange({
						state,
						orderedIds,
						targetId: id,
						isAdditive: isToggleSelection,
					});
				}

				if (isToggleSelection) {
					return toggleSelection({
						state,
						id,
					});
				}

				return replaceSelection({
					ids: [id],
					anchorId: id,
				});
			});
		},
		[],
	);

	const selectUnselectedItem = useCallback((id: string) => {
		setSelectionState((state) => {
			if (getIsSelected({ state, id })) {
				return state;
			}

			return replaceSelection({ ids: [id], anchorId: id });
		});
	}, []);

	const handleItemMouseDown = useCallback(
		({
			event,
			id,
		}: {
			event: React.MouseEvent<HTMLDivElement>;
			id: string;
		}) => {
			if (event.button !== 2) {
				return;
			}

			selectUnselectedItem(id);
		},
		[selectUnselectedItem],
	);

	const handleBoxSelectionChange = useCallback(
		(change: Parameters<typeof applyBoxSelection>[0]) => {
			setSelectionState(applyBoxSelection(change));
		},
		[],
	);

	const { selectionBox, handleMouseDown, isSelecting, shouldIgnoreClick } =
		useBoxSelect({
			containerRef,
			resolveIntersections,
			selectedIds: selectionState.selectedIds,
			anchorId: selectionState.anchorId,
			onSelectionChange: handleBoxSelectionChange,
			shouldStartSelection,
		});

	const handleBackgroundClick = useCallback(
		(event: React.MouseEvent<HTMLDivElement>) => {
			const clickedSelectableItem =
				event.target instanceof Element &&
				event.target.closest(`[${SELECTABLE_ITEM_ATTRIBUTE}='true']`);
			const isIgnoringClick = shouldIgnoreClick();
			if (clickedSelectableItem || isIgnoringClick) {
				return;
			}

			clearSelectionState();
		},
		[clearSelectionState, shouldIgnoreClick],
	);

	const handleBackgroundKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLDivElement>) => {
			if (event.target !== event.currentTarget) {
				return;
			}

			if (event.key !== "Enter" && event.key !== " " && event.key !== "Escape") {
				return;
			}

			event.preventDefault();
			clearSelectionState();
		},
		[clearSelectionState],
	);

	useEffect(() => {
		setSelectionState((state) =>
			pruneSelection({
				state,
				orderedIds,
			}),
		);
	}, [orderedIds]);

	useEffect(() => {
		onSelectionChange?.(selectionState);
	}, [onSelectionChange, selectionState]);

	useEffect(() => {
		if (!revealId) {
			return;
		}

		setHighlightedId(revealId);
		const element = getItemElement(revealId);
		if (element) element.scrollIntoView({ block: "center" });
		else pendingRef.current = { id: revealId, focus: false };

		const timer = setTimeout(() => {
			setHighlightedId(null);
			onRevealComplete?.();
		}, 1500);

		return () => {
			clearTimeout(timer);
			// Not scrolled to later, when the item is drawn long after.
			if (pendingRef.current?.id === revealId && !pendingRef.current.focus) pendingRef.current = null;
		};
	}, [getItemElement, onRevealComplete, revealId]);

	const isBoxSelecting = isSelecting;

	const tabStopId = useMemo(() => {
		const present = new Set(orderedIds);
		if (activeId && present.has(activeId)) return activeId;
		if (selectionState.anchorId && present.has(selectionState.anchorId)) return selectionState.anchorId;
		return orderedIds[0] ?? null;
	}, [activeId, orderedIds, selectionState.anchorId]);

	/** Arrow keys, Home and End move to another item; Shift extends the selection, Ctrl only moves. */
	const handleItemNavigation = useCallback(
		({ event, id }: { event: React.KeyboardEvent<HTMLDivElement>; id: string }) => {
			const orderedIds = orderedIdsRef.current;
			const index = orderedIds.indexOf(id);
			if (index < 0) return false;
			const last = orderedIds.length - 1;
			const next = event.key === "ArrowDown" || event.key === "ArrowRight" ? Math.min(last, index + 1)
				: event.key === "ArrowUp" || event.key === "ArrowLeft" ? Math.max(0, index - 1)
				: event.key === "Home" ? 0
				: event.key === "End" ? last
				: -1;
			if (next < 0) return false;
			event.preventDefault();
			const targetId = orderedIds[next];
			setActiveId(targetId);
			const target = getItemElement(targetId);
			if (target) target.focus();
			else pendingRef.current = { id: targetId, focus: true };
			if (event.ctrlKey || event.metaKey) return true;
			setSelectionState((state) =>
				event.shiftKey
					? selectRange({ state: state.anchorId ? state : replaceSelection({ ids: [id], anchorId: id }), orderedIds, targetId, isAdditive: false })
					: replaceSelection({ ids: [targetId], anchorId: targetId }),
			);
			return true;
		},
		[getItemElement],
	);

	// Items read their own state from the store: set here for this render, announced once it commits.
	const [store] = useState(() => createItemStore({ selected: selectedIdSet, highlightedId, tabStopId }));
	store.set({ selected: selectedIdSet, highlightedId, tabStopId });
	useLayoutEffect(() => {
		store.notify();
	}, [store, selectedIdSet, highlightedId, tabStopId]);
	const itemContextValue = useMemo(
		() => ({
			store,
			clearSelection: clearSelectionState,
			handleItemClick,
			handleItemMouseDown,
			registerItem,
			setActiveId,
			handleItemNavigation,
		}),
		[store, clearSelectionState, handleItemClick, handleItemMouseDown, registerItem, handleItemNavigation],
	);

	const contextValue = useMemo(() => {
		return {
			selectedIds: selectionState.selectedIds,
			anchorId: selectionState.anchorId,
			highlightedId,
			isBoxSelecting,
			isSelected,
			clearSelection: clearSelectionState,
			handleItemClick,
			handleItemMouseDown,
			registerItem,
			tabStopId,
			setActiveId,
			handleItemNavigation,
		};
	}, [
		tabStopId,
		handleItemNavigation,
		clearSelectionState,
		handleItemClick,
		handleItemMouseDown,
		highlightedId,
		isBoxSelecting,
		isSelected,
		registerItem,
		selectionState.anchorId,
		selectionState.selectedIds,
	]);

	return (
		<SelectionContext.Provider value={contextValue}>
			<SelectionItemContext.Provider value={itemContextValue}>
			<div
				ref={containerRef}
				// While a box is drawn, the items let the pointer through (one class here, not on every item).
				className={cn("relative min-h-full", isBoxSelecting && "[&_[data-selectable-item=true]]:pointer-events-none", className)}
				role="listbox"
				aria-label={ariaLabel}
				aria-multiselectable="true"
				// With items, Tab stops on one of them instead of on the list too.
				tabIndex={orderedIds.length > 0 ? -1 : 0}
				onMouseDown={handleMouseDown}
				onClick={handleBackgroundClick}
				onKeyDown={handleBackgroundKeyDown}
			>
				{children}
				<SelectionBox bounds={selectionBox?.bounds ?? null} />
			</div>
			</SelectionItemContext.Provider>
		</SelectionContext.Provider>
	);
}
