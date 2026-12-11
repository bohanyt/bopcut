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
import {
	type RailEntry,
	railEntryOf,
	railFor,
	useAssetsPanelStore,
} from "@/components/editor/panels/assets/assets-panel-store";
import { useEditor } from "@/editor/use-editor";
import { useWaitingCandidates } from "@/candidates/waiting";

/** Footage goals waiting for a pick in the open project: a badge where the candidates are. */
export function useCandidatesBadge(): number {
	return useWaitingCandidates(useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null));
}

/** The tab a rail place opens: the one last open there, else its first. */
function tabToOpen(entry: RailEntry, last: string | undefined) {
	return entry.tabs.find((tab) => tab === last) ?? entry.tabs[0];
}

export function TabBar() {
	const { t, style } = useI18n();
	const { activeTab, setActiveTab, lastInPlace } = useAssetsPanelStore();
	const [showTopFade, setShowTopFade] = useState(false);
	const [showBottomFade, setShowBottomFade] = useState(false);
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
		const next = event.key === "ArrowDown" ? (index + 1) % rail.length
			: event.key === "ArrowUp" ? (index - 1 + rail.length) % rail.length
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

		const { scrollTop, scrollHeight, clientHeight } = element;
		setShowTopFade(scrollTop > 0);
		setShowBottomFade(scrollTop < scrollHeight - clientHeight - 1);
	}, []);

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

	return (
		<div className="relative flex">
			<div
				ref={scrollRef}
				role="tablist"
				aria-orientation="vertical"
				aria-label={t("assets.tabs")}
				onKeyDown={onTabKeyDown}
				className="scrollbar-hidden relative flex size-full p-1 flex-col items-center justify-start gap-0.5 overflow-y-auto"
			>
				{rail.map((entry) => {
					const label = t(entry.labelKey);
					const selected = entry === current;
					const badge = entry.tabs.includes("candidates") ? waiting : 0;
					return (
						<Tooltip key={entry.key} delayDuration={10}>
							<TooltipTrigger asChild>
								<Button
									variant={selected ? "secondary" : "ghost"}
									size="icon"
									role="tab"
									aria-selected={selected}
									tabIndex={selected ? 0 : -1}
									aria-label={badge ? `${label}, ${t("candidates.waiting", { count: badge })}` : label}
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

			<FadeOverlay direction="top" show={showTopFade} />
			<FadeOverlay direction="bottom" show={showBottomFade} />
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
	direction: "top" | "bottom";
	show: boolean;
}) {
	return (
		<div
			className={cn(
				"pointer-events-none absolute right-0 left-0 h-6",
				direction === "top" && show
					? "from-background top-0 bg-linear-to-b to-transparent"
					: "from-background bottom-0 bg-linear-to-t to-transparent",
			)}
		/>
	);
}
