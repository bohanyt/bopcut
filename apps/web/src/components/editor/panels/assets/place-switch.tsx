"use client";

import { useI18n } from "@/i18n/provider";
import { useEditor } from "@/editor/use-editor";
import { useWaitingCount } from "@/candidates/waiting";
import { cn } from "@/utils/ui";
import { type RailEntry, tabs, useAssetsPanelStore } from "./assets-panel-store";
import { CountBadge } from "./tabbar";

/** The tabs a shared rail place holds (Media and Stickers, Text and Captions, Brief and Candidates), side by side. */
export function PlaceSwitch({ entry }: { entry: RailEntry }) {
	const { t } = useI18n();
	const { activeTab, setActiveTab } = useAssetsPanelStore();
	const waiting = useWaitingCount(useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null));
	// Left and Right, Home and End move between them and open the one they land on.
	const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
		const index = entry.tabs.indexOf(activeTab);
		const last = entry.tabs.length - 1;
		const next = event.key === "ArrowRight" ? (index + 1) % entry.tabs.length
			: event.key === "ArrowLeft" ? (index - 1 + entry.tabs.length) % entry.tabs.length
			: event.key === "Home" ? 0
			: event.key === "End" ? last
			: -1;
		if (next < 0) return;
		event.preventDefault();
		setActiveTab(entry.tabs[next]);
		event.currentTarget.querySelectorAll<HTMLElement>("[role='tab']")[next]?.focus();
	};
	return (
		<div role="tablist" aria-label={t(entry.labelKey)} data-place-switch={entry.key} onKeyDown={onKeyDown} className="flex shrink-0 gap-1 border-b p-1.5">
			{entry.tabs.map((tab) => {
				const selected = tab === activeTab;
				const badge = tab === "candidates" ? waiting : 0;
				const label = t(tabs[tab].labelKey);
				return (
					<button
						key={tab}
						type="button"
						role="tab"
						aria-selected={selected}
						tabIndex={selected ? 0 : -1}
						aria-label={badge ? `${label}, ${t("candidates.waiting", { count: badge })}` : undefined}
						data-place-tab={tab}
						onClick={() => setActiveTab(tab)}
						className={cn(
							"focus-visible:ring-ring flex h-8 pointer-coarse:h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-sm px-2 text-sm outline-none focus-visible:ring-1",
							selected ? "bg-secondary text-foreground font-medium" : "text-muted-foreground hover:bg-accent hover:text-foreground",
						)}
					>
						<span className="truncate">{label}</span>
						{badge > 0 && <CountBadge count={badge} />}
					</button>
				);
			})}
		</div>
	);
}
