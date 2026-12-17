"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { useI18n } from "@/i18n/provider";
import { Separator } from "@/components/ui/separator";
import { railEntryOf, railFor, type Tab, useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { InSharedPlace } from "@/components/editor/panels/assets/views/base-panel";
import { PlaceSwitch } from "./place-switch";
import { LoadBoundary } from "@/components/editor/load-boundary";
import { TabBar } from "./tabbar";
import { MediaView } from "./views/assets";

const deferPanel = (load: () => Promise<ComponentType>) =>
	dynamic(() => load().then((view) => ({ default: view })), { ssr: false });

const SoundsView = deferPanel(() => import("@/sounds/components/assets-view").then((m) => m.SoundsView));
const TextView = deferPanel(() => import("@/text/components/assets-view").then((m) => m.TextView));
const TemplatesView = deferPanel(() => import("@/templates/components/templates-view").then((m) => m.TemplatesView));
const StickersView = deferPanel(() => import("@/stickers/components/assets-view").then((m) => m.StickersView));
const EffectsView = deferPanel(() => import("@/effects/components/assets-view").then((m) => m.EffectsView));
const Captions = deferPanel(() => import("@/subtitles/components/assets-view").then((m) => m.Captions));
const BriefView = deferPanel(() => import("@/brief/components/brief-view").then((m) => m.BriefView));
const CandidatesView = deferPanel(() => import("@/candidates/components/candidates-view").then((m) => m.CandidatesView));

export function AssetsPanel() {
	const { style } = useI18n();
	const { activeTab } = useAssetsPanelStore();
	// In the five-place rail, a place with several tabs shows them side by side above the open one.
	const place = railEntryOf(railFor(style), activeTab);
	const shared = place.tabs.length > 1;

	const viewFactories: Record<Tab, () => React.ReactNode> = {
		brief: () => <BriefView />,
		candidates: () => <CandidatesView />,
		media: () => <MediaView />,
		sounds: () => <SoundsView />,
		text: () => <TextView />,
		templates: () => <TemplatesView />,
		stickers: () => <StickersView />,
		effects: () => <EffectsView />,
		captions: () => <Captions />,
	};

	return (
		<div className="panel bg-background flex h-full rounded-sm border overflow-hidden">
			<TabBar />
			<Separator orientation="vertical" />
			<div className="flex min-w-0 flex-1 flex-col overflow-hidden">
				{shared && <PlaceSwitch entry={place} />}
				<div className="min-h-0 flex-1 overflow-hidden">
					<InSharedPlace.Provider value={shared}>
						<LoadBoundary key={activeTab}>{viewFactories[activeTab]()}</LoadBoundary>
					</InSharedPlace.Provider>
				</div>
			</div>
		</div>
	);
}
