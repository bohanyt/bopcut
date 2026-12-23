import type { StaticMessageKey } from "@/i18n/translate";
import type { EditorStyle } from "@/editor/editor-style";
import type { ElementType } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
	ClosedCaptionIcon,
	Exchange01Icon,
	FlipHorizontalIcon,
	Folder03Icon,
	Happy01Icon,
	HeadphonesIcon,
	LayoutTopIcon,
	MagicWand05Icon,
	MusicNote03Icon,
	TextIcon,
	ColorsIcon,
	Idea01Icon,
	Album02Icon,
	AiBrain01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type MediaFilter, NO_MEDIA_FILTER } from "./media-filter";

export const TAB_KEYS = [
	"brief",
	"media",
	"candidates",
	"sounds",
	"text",
	"templates",
	"stickers",
	"effects",
	"transitions",
	"captions",
] as const;

export type Tab = (typeof TAB_KEYS)[number];

const createHugeiconsIcon =
	({ icon }: { icon: IconSvgElement }) =>
	({ className }: { className?: string }) => (
		<HugeiconsIcon icon={icon} className={className} />
	);

export const tabs = {
	brief: {
		icon: createHugeiconsIcon({ icon: Idea01Icon }),
		labelKey: "brief.tab",
	},
	candidates: {
		icon: createHugeiconsIcon({ icon: Album02Icon }),
		labelKey: "candidates.tab",
	},
	media: {
		icon: createHugeiconsIcon({ icon: Folder03Icon }),
		labelKey: "assets.media",
	},
	sounds: {
		icon: createHugeiconsIcon({ icon: HeadphonesIcon }),
		labelKey: "assets.sounds",
	},
	text: {
		icon: createHugeiconsIcon({ icon: TextIcon }),
		labelKey: "common.text",
	},
	templates: {
		icon: createHugeiconsIcon({ icon: LayoutTopIcon }),
		labelKey: "assets.templates",
	},
	stickers: {
		icon: createHugeiconsIcon({ icon: Happy01Icon }),
		labelKey: "assets.stickers",
	},
	effects: {
		icon: createHugeiconsIcon({ icon: MagicWand05Icon }),
		labelKey: "properties.effects",
	},
	transitions: {
		icon: createHugeiconsIcon({ icon: Exchange01Icon }),
		labelKey: "assets.transitions",
	},
	captions: {
		icon: createHugeiconsIcon({ icon: ClosedCaptionIcon }),
		labelKey: "assets.captions",
	},
} satisfies Record<
	Tab,
	{ icon: ElementType<{ className?: string }>; labelKey: StaticMessageKey }
>;

type TabIcon = ElementType<{ className?: string }>;

/**
 * One place on the rail (the tabs on top in the CapCut and Filmora styles): a single tab, or several chosen
 * at the top of the panel (as Media and Stickers share Media in the bopcut, Premiere Pro and After Effects styles).
 */
export type RailEntry = { key: string; icon: TabIcon; labelKey: StaticMessageKey; tabs: readonly Tab[] };

const single = (tab: Tab): RailEntry => ({ key: tab, icon: tabs[tab].icon, labelKey: tabs[tab].labelKey, tabs: [tab] });
const AI_PLACE: RailEntry = { key: "ai", icon: createHugeiconsIcon({ icon: AiBrain01Icon }), labelKey: "assets.ai", tabs: ["brief", "candidates"] };

/** Five places: what is added (media, text, sound, effects), then the AI's brief and footage picks. */
const GROUPED_RAIL: readonly RailEntry[] = [
	{ key: "media", icon: tabs.media.icon, labelKey: "assets.media", tabs: ["media", "stickers"] },
	{ key: "text", icon: tabs.text.icon, labelKey: "common.text", tabs: ["text", "templates", "captions"] },
	single("sounds"),
	{ ...single("effects"), tabs: ["effects", "transitions"] },
	AI_PLACE,
];

/** CapCut's, Filmora's and DaVinci Resolve's tabs in their own order (CapCut has its text templates in Text); the AI's brief and picks come last. */
const APP_RAILS: Partial<Record<EditorStyle, readonly RailEntry[]>> = {
	capcut: [single("media"), single("sounds"), { ...single("text"), tabs: ["text", "templates"] }, single("stickers"), single("effects"), single("transitions"), single("captions"), AI_PLACE],
	// Its Effects library holds the transitions, the titles and the effects.
	resolve: [GROUPED_RAIL[0], { ...single("effects"), tabs: ["transitions", "templates", "text", "effects"] }, single("sounds"), single("captions"), AI_PLACE],
	filmora: [
		single("media"),
		{ ...single("sounds"), icon: createHugeiconsIcon({ icon: MusicNote03Icon }) },
		single("text"),
		single("templates"),
		{ ...single("transitions"), icon: createHugeiconsIcon({ icon: FlipHorizontalIcon }) },
		...(["effects", "stickers", "captions"] as const).map(single),
		AI_PLACE,
	],
};

/** The left rail in `style`. Every tab is on it once. */
export function railFor(style: EditorStyle): readonly RailEntry[] {
	return APP_RAILS[style] ?? GROUPED_RAIL;
}

/** The rail place `tab` is in. */
export function railEntryOf(rail: readonly RailEntry[], tab: Tab): RailEntry {
	return rail.find((entry) => entry.tabs.includes(tab)) ?? rail[0];
}

export type MediaViewMode = "grid" | "list";
export type MediaSortKey = "name" | "type" | "duration" | "size";
export type MediaSortOrder = "asc" | "desc";

interface AssetsPanelStore {
	activeTab: Tab;
	setActiveTab: (tab: Tab) => void;
	/** The tab last open in each shared rail place, opened again when that place is chosen (this visit only). */
	lastInPlace: Partial<Record<string, Tab>>;
	highlightMediaId: string | null;
	requestRevealMedia: (mediaId: string) => void;
	clearHighlight: () => void;

	/** The link **Add from a link** opens with, when it was asked for elsewhere (a dropped video too long to fetch whole). */
	partOfLink: string | null;
	openPartOfLink: (link: string) => void;
	clearPartOfLink: () => void;

	/* Media */
	mediaViewMode: MediaViewMode;
	setMediaViewMode: (mode: MediaViewMode) => void;
	mediaSortBy: MediaSortKey;
	mediaSortOrder: MediaSortOrder;
	setMediaSort: (args: { key: MediaSortKey; order: MediaSortOrder }) => void;
	/** The bin's search and type filter (this visit only; it shows nothing in another project). */
	mediaFilter: MediaFilter;
	setMediaFilter: (filter: MediaFilter) => void;
	clearMediaFilter: () => void;
}

/** `tab` open, and remembered as the last one open in its shared place (whatever the style: one visit's habit). */
function opened(state: Pick<AssetsPanelStore, "lastInPlace">, tab: Tab): Pick<AssetsPanelStore, "activeTab" | "lastInPlace"> {
	const place = GROUPED_RAIL.find((entry) => entry.tabs.includes(tab));
	if (!place || place.tabs.length < 2 || state.lastInPlace[place.key] === tab) return { activeTab: tab, lastInPlace: state.lastInPlace };
	return { activeTab: tab, lastInPlace: { ...state.lastInPlace, [place.key]: tab } };
}

export const useAssetsPanelStore = create<AssetsPanelStore>()(
	persist(
		(set) => ({
			activeTab: "media",
			setActiveTab: (tab) => set((state) => opened(state, tab)),
			lastInPlace: {},
			highlightMediaId: null,
			requestRevealMedia: (mediaId) =>
				set((state) => ({ ...opened(state, "media"), highlightMediaId: mediaId })),
			clearHighlight: () => set({ highlightMediaId: null }),
			partOfLink: null,
			openPartOfLink: (link) => set((state) => ({ ...opened(state, "media"), partOfLink: link })),
			clearPartOfLink: () => set({ partOfLink: null }),
			mediaViewMode: "grid",
			setMediaViewMode: (mode) => set({ mediaViewMode: mode }),
			mediaSortBy: "name",
			mediaSortOrder: "asc",
			setMediaSort: ({ key, order }) =>
				set({ mediaSortBy: key, mediaSortOrder: order }),
			mediaFilter: NO_MEDIA_FILTER,
			setMediaFilter: (filter) => set({ mediaFilter: filter }),
			clearMediaFilter: () => set({ mediaFilter: NO_MEDIA_FILTER }),
		}),
		{
			name: "assets-panel",
			partialize: (state) => ({
				mediaViewMode: state.mediaViewMode,
				mediaSortBy: state.mediaSortBy,
				mediaSortOrder: state.mediaSortOrder,
			}),
		},
	),
);
