"use client";

import { forwardRef, useCallback, useSyncExternalStore } from "react";
import { useSelectionItemContext } from "@/selection/context";
import { ITEM_HIGHLIGHTED, ITEM_SELECTED, ITEM_TAB_STOP } from "@/selection/item-store";
import { SELECTABLE_ITEM_ATTRIBUTE } from "@/selection/attributes";
import type { SelectableItemProps } from "@/selection/types";
import { cn } from "@/utils/ui";

function setForwardedRef<T>({
	ref,
	value,
}: {
	ref: React.ForwardedRef<T>;
	value: T | null;
}) {
	if (typeof ref === "function") {
		ref(value);
		return;
	}

	if (ref) {
		ref.current = value;
	}
}

export const SelectableItem = forwardRef<HTMLDivElement, SelectableItemProps>(
	function SelectableItem(
		{
			id,
			children,
			className,
			onClick,
			onKeyDown,
			onMouseDown,
			onContextMenu,
			tabIndex,
			...rest
		}: SelectableItemProps,
		forwardedRef,
	) {
		const {
			store,
			handleItemClick,
			handleItemMouseDown,
			registerItem,
			setActiveId,
			handleItemNavigation,
			clearSelection,
		} = useSelectionItemContext();
		// Only this item's own state: a click elsewhere in the list does not draw it again.
		const flags = useSyncExternalStore(store.subscribe, () => store.flagsOf(id), () => store.flagsOf(id));
		const isItemSelected = (flags & ITEM_SELECTED) !== 0;
		const isItemHighlighted = (flags & ITEM_HIGHLIGHTED) !== 0;
		const stateClassName = cn(
			"relative",
			isItemSelected && "ring-1 ring-primary rounded-sm bg-primary/10",
			isItemHighlighted &&
				(isItemSelected
					? "rounded-sm shadow-[0_0_0_1px_hsl(var(--primary))]"
					: "ring-1 ring-primary/60 rounded-sm bg-primary/5"),
		);

		const handleRef = useCallback(
			(element: HTMLDivElement | null) => {
				registerItem(id, element);
				setForwardedRef({ ref: forwardedRef, value: element });
			},
			[forwardedRef, id, registerItem],
		);

		return (
			<div
				ref={handleRef}
				className={cn(stateClassName, className)}
				{...{ [SELECTABLE_ITEM_ATTRIBUTE]: "true" }}
				role="option"
				aria-selected={isItemSelected}
				tabIndex={tabIndex ?? (flags & ITEM_TAB_STOP ? 0 : -1)}
				onFocus={(event) => {
					if (event.target === event.currentTarget) setActiveId(id);
				}}
				onClick={(event) => {
					onClick?.(event);
					if (event.defaultPrevented) {
						return;
					}

					handleItemClick({ event, id });
				}}
				onMouseDown={(event) => {
					onMouseDown?.(event);
					if (event.defaultPrevented) {
						return;
					}

					handleItemMouseDown({ event, id });
				}}
				onKeyDown={(event) => {
					onKeyDown?.(event);
					if (event.defaultPrevented || event.target !== event.currentTarget) {
						return;
					}

					if (handleItemNavigation({ event, id })) {
						return;
					}

					if (event.key === "Escape") {
						event.preventDefault();
						clearSelection();
						return;
					}

					if (event.key !== "Enter" && event.key !== " ") {
						return;
					}

					event.preventDefault();
					handleItemClick({ event, id });
				}}
				onContextMenu={onContextMenu}
				{...rest}
			>
				{children}
			</div>
		);
	},
);
