"use client";

import { useI18n } from "@/i18n/provider";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/ui";
import { assetTabLook, tabsOnTop } from "@/editor/editor-style";
import {
	type RailEntry,
	railEntryOf,
	railFor,
	useAssetsPanelStore,
} from "@/components/editor/panels/assets/assets-panel-store";
import { useEditor } from "@/editor/use-editor";
import { useWaitingCandidates } from "@/candidates/waiting";

/** Footage goals waiting for a pick in the open project: a badge where the candidates are. */
function useCandidatesBadge(): number {
	return useWaitingCandidates(useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null));
}

/** The tab a rail place opens: the one last open there, else its first. */
function tabToOpen(entry: RailEntry, last: string | undefined) {
	return entry.tabs.find((tab) => tab === last) ?? entry.tabs[0];
}

export function TabBar() {
	const { t, style } = useI18n();
	const { activeTab, setActiveTab, lastInPlace } = useAssetsPanelStore();
	const onTop = tabsOnTop(style);
	const look = assetTabLook(style);
	const low = look !== "over";
	const [showStartFade, setShowStartFade] = useState(false);
	const [showEndFade, setShowEndFade] = useState(false);
	const scrollRef = useRef<HTMLDivElement>(null);
	const waiting = useCandidatesBadge();
	const rail = railFor(style);
	const current = railEntryOf(rail, activeTab);
	const open = (entry: RailEntry) => {
		if (entry !== current) setActiveTab(tabToOpen(entry, lastInPlace[entry.key]));
	};
	// Arrow keys, Home and End move between the rail's places and open the one they land on.
	const onTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
		const index = rail.indexOf(current);
		const next = event.key === (onTop ? "ArrowRight" : "ArrowDown") ? (index + 1) % rail.length
			: event.key === (onTop ? "ArrowLeft" : "ArrowUp") ? (index - 1 + rail.length) % rail.length
			: event.key === "Home" ? 0
			: event.key === "End" ? rail.length - 1
			: -1;
		if (next < 0) return;
		event.preventDefault();
		open(rail[next]);
		scrollRef.current?.querySelectorAll<HTMLElement>("[role='tab']")[next]?.focus();
	};

	const checkScrollPosition = useCallback(() => {
		const element = scrollRef.current;
		if (!element) return;

		const [at, size, view] = onTop ? [element.scrollLeft, element.scrollWidth, element.clientWidth] : [element.scrollTop, element.scrollHeight, element.clientHeight];
		setShowStartFade(at > 0);
		setShowEndFade(at < size - view - 1);
	}, [onTop]);

	useEffect(() => {
		const element = scrollRef.current;
		if (!element) return;

		checkScrollPosition();
		element.addEventListener("scroll", checkScrollPosition);

		const resizeObserver = new ResizeObserver(checkScrollPosition);
		resizeObserver.observe(element);

		return () => {
			element.removeEventListener("scroll", checkScrollPosition);
			resizeObserver.disconnect();
		};
	}, [checkScrollPosition]);

	// In a narrow panel the row on top scrolls: the open tab stays in sight, also when it was opened from elsewhere.
	useEffect(() => {
		if (onTop) scrollRef.current?.querySelector(`[data-rail="${current.key}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [onTop, current.key]);

	return (
		<div className={cn("relative flex", onTop && "shrink-0")}>
			<div
				ref={scrollRef}
				role="tablist"
				aria-orientation={onTop ? "horizontal" : "vertical"}
				aria-label={t("assets.tabs")}
				onKeyDown={onTabKeyDown}
				// A mouse wheel moves the row on top sideways.
				onWheel={(event) => { if (onTop && !event.deltaX) event.currentTarget.scrollLeft += event.deltaY; }}
				data-named-tabs={onTop ? "" : undefined}
				className={cn("scrollbar-hidden relative flex size-full justify-start gap-0.5", low ? "px-1" : "p-1", onTop ? "flex-row overflow-x-auto" : "flex-col items-center overflow-y-auto")}
			>
				{rail.map((entry) => {
					const label = t(entry.labelKey);
					const selected = entry === current;
					const badge = entry.tabs.includes("candidates") ? waiting : 0;
					const name = badge ? `${label}, ${t("candidates.waiting", { count: badge })}` : label;
					if (onTop) {
						return (
							<button
								key={entry.key}
								type="button"
								role="tab"
								aria-selected={selected}
								tabIndex={selected ? 0 : -1}
								aria-label={name}
								data-rail={entry.key}
								onClick={() => open(entry)}
								className={cn(
									"focus-visible:ring-ring relative flex shrink-0 items-center justify-center whitespace-nowrap outline-none focus-visible:ring-1",
<<<<<<< HEAD
									words ? "h-7 px-2 text-xs pointer-coarse:h-9" : "h-12 min-w-11 flex-auto shrink-0 flex-col gap-1 rounded-sm px-1 text-[0.6875rem] leading-none [&_svg]:size-4.5",
									selected ? cn(words ? "text-foreground" : "text-primary font-medium") : "text-muted-foreground hover:text-foreground",
=======
									low ? "h-7 gap-1.5 px-2 text-xs [&_svg]:size-3.5" : "h-12 min-w-11 flex-auto shrink-0 flex-col gap-1 rounded-sm px-1 text-[0.6875rem] leading-none [&_svg]:size-4.5",
									selected ? cn(low ? "text-foreground" : "text-primary font-medium") : "text-muted-foreground hover:text-foreground",
>>>>>>> 0646e18d0 (WIP resolve style)
								)}
							>
								{look !== "words" && <entry.icon />}
								{label}
								{badge > 0 && <CountBadge count={badge} className="absolute top-0.5 right-1" />}
							</button>
						);
					}
					return (
						<Tooltip key={entry.key} delayDuration={10}>
							<TooltipTrigger asChild>
								<Button
									variant={selected ? "secondary" : "ghost"}
									size="icon"
									role="tab"
									aria-selected={selected}
									tabIndex={selected ? 0 : -1}
									aria-label={name}
									data-rail={entry.key}
									className={cn(
										"relative shrink-0",
										"h-8 w-8",
										!selected && "text-muted-foreground",
									)}
									onClick={() => open(entry)}
								>
									<entry.icon />
									{badge > 0 && <CountBadge count={badge} className="absolute -top-0.5 -right-0.5" />}
								</Button>
							</TooltipTrigger>
							<TooltipContent
								side="right"
								align="center"
								variant="sidebar"
								sideOffset={8}
							>
								<div className="text-foreground text-sm leading-none font-medium">
									{label}
								</div>
							</TooltipContent>
						</Tooltip>
					);
				})}
			</div>

			<FadeOverlay direction={onTop ? "left" : "top"} show={showStartFade} />
			<FadeOverlay direction={onTop ? "right" : "bottom"} show={showEndFade} />
		</div>
	);
}

/** A small count over a tab: footage goals waiting for a pick. */
export function CountBadge({ count, className }: { count: number; className?: string }) {
	return (
		<span
			aria-hidden
			data-count-badge
			className={cn("bg-primary text-primary-foreground pointer-events-none min-w-3.5 rounded-full px-1 text-center text-[0.6rem] leading-3.5 font-medium tabular-nums", className)}
		>
			{count > 9 ? "9+" : count}
		</span>
	);
}

function FadeOverlay({
	direction,
	show,
}: {
	direction: "top" | "bottom" | "left" | "right";
	show: boolean;
}) {
	if (!show) return null;
	return (
		<div
			className={cn(
				"from-background pointer-events-none absolute to-transparent",
				direction === "top" && "inset-x-0 top-0 h-6 bg-linear-to-b",
				direction === "bottom" && "inset-x-0 bottom-0 h-6 bg-linear-to-t",
				direction === "left" && "inset-y-0 left-0 w-6 bg-linear-to-r",
				direction === "right" && "inset-y-0 right-0 w-6 bg-linear-to-l",
			)}
		/>
	);
}
