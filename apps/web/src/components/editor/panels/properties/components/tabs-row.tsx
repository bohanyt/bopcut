"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "@/utils/ui";

/** The properties tabs by name in a row on top, as CapCut and Filmora have them; DaVinci Resolve has an icon over each. One tab needs no row: its sections carry their own titles. */
export function TabsRow({ tabs, active, onPick }: { tabs: readonly { id: string; label: string; icon?: ReactNode }[]; active: string; onPick: (id: string) => void }) {
	const row = useRef<HTMLDivElement>(null);
	// A tab opened from elsewhere (a menu, a shortcut) comes into view.
	useEffect(() => {
		row.current?.querySelector(`[data-tab="${active}"]`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	}, [active]);
	if (tabs.length < 2) return null;
	return (
		<div
			ref={row}
			data-properties-tabs
			className="scrollbar-hidden flex shrink-0 gap-1 overflow-x-auto border-b px-2"
			// A mouse wheel moves the row sideways.
			onWheel={(event) => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY; }}
		>
			{tabs.map(({ id, label, icon }) => (
				<button
					key={id}
					type="button"
					data-tab={id}
					aria-label={label}
					aria-current={id === active || undefined}
					onClick={() => onPick(id)}
					className={cn(
						"focus-visible:ring-ring h-9 shrink-0 border-b-2 px-1.5 text-sm whitespace-nowrap outline-none focus-visible:ring-1",
						id === active ? "border-primary text-foreground font-medium" : "text-muted-foreground hover:text-foreground border-transparent",
					)}
				>
					{icon}
					{label}
				</button>
			))}
		</div>
	);
}
