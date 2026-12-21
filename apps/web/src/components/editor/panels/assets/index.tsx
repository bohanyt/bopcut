"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { useI18n } from "@/i18n/provider";
import { Separator } from "@/components/ui/separator";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";
import { tabsOnTop } from "@/editor/editor-style";
import { cn } from "@/utils/ui";
import { useFindMoments } from "@/media/find-moments/store";
import { railEntryOf, railFor, type Tab, useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { InSharedPlace } from "@/components/editor/panels/assets/views/base-panel";
import { PlaceSwitch } from "./place-switch";
import { LoadBoundary } from "@/components/editor/load-boundary";
import { TabBar } from "./tabbar";
import { MediaView } from "./views/assets";

const deferPanel = (load: () => Promise<ComponentType>) =>
	dynamic(() => load().then((view) => ({ default: view })), { ssr: false });

const FindMoments = dynamic(() => import("@/media/find-moments/find-moments").then((m) => ({ default: m.FindMoments })), { ssr: false });
const SoundsView = deferPanel(() => import("@/sounds/components/assets-view").then((m) => m.SoundsView));
const TextView = deferPanel(() => import("@/text/components/assets-view").then((m) => m.TextView));
const TemplatesView = deferPanel(() => import("@/templates/components/templates-view").then((m) => m.TemplatesView));
const StickersView = deferPanel(() => import("@/stickers/components/assets-view").then((m) => m.StickersView));
const EffectsView = deferPanel(() => import("@/effects/components/assets-view").then((m) => m.EffectsView));
const TransitionsView = deferPanel(() => import("@/timeline/components/transitions-view").then((m) => m.TransitionsView));
const Captions = deferPanel(() => import("@/subtitles/components/assets-view").then((m) => m.Captions));
const BriefView = deferPanel(() => import("@/brief/components/brief-view").then((m) => m.BriefView));
const CandidatesView = deferPanel(() => import("@/candidates/components/candidates-view").then((m) => m.CandidatesView));

export function AssetsPanel() {
	const { style } = useI18n();
	const { activeTab } = useAssetsPanelStore();
	// In the five-place rail, a place with several tabs shows them side by side above the open one.
	const place = railEntryOf(railFor(style), activeTab);
	const shared = place.tabs.length > 1;
	const onTop = tabsOnTop(style);
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const moments = useFindMoments(({ open }) => (activeTab === "media" && open?.projectId === projectId ? open.mediaId : null));
	// On a phone the words of a recording take the whole sheet; its own button goes back to the panels.
	const isWhole = useIsMobile() && moments !== null;

	const viewFactories: Record<Tab, () => React.ReactNode> = {
		brief: () => <BriefView />,
		candidates: () => <CandidatesView />,
		media: () => (moments ? <FindMoments mediaId={moments} /> : <MediaView />),
		sounds: () => <SoundsView />,
		text: () => <TextView />,
		templates: () => <TemplatesView />,
		stickers: () => <StickersView />,
		effects: () => <EffectsView />,
		transitions: () => <TransitionsView />,
		captions: () => <Captions />,
	};

	return (
		<div className={cn("panel bg-background flex h-full rounded-sm border overflow-hidden", onTop && "flex-col")}>
			{!isWhole && (
				<>
					<TabBar />
					<Separator orientation={onTop ? "horizontal" : "vertical"} />
				</>
			)}
			<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
				{shared && !isWhole && <PlaceSwitch entry={place} />}
				<div className="min-h-0 flex-1 overflow-hidden">
					{/* The row on top and the switch name the open tab, so its header does not. */}
					<InSharedPlace.Provider value={shared || (onTop && !isWhole)}>
						<LoadBoundary key={moments ? "moments" : activeTab}>{viewFactories[activeTab]()}</LoadBoundary>
					</InSharedPlace.Provider>
				</div>
			</div>
		</div>
	);
}
