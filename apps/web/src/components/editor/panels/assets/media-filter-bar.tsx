"use client";

import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import type { MediaFilter, MediaTypeFilter } from "./media-filter";

const MEDIA_TYPE_FILTERS = [
	{ type: "all", label: "common.all" },
	{ type: "video", label: "assets.video" },
	{ type: "audio", label: "common.audio" },
	{ type: "image", label: "assets.image" },
	{ type: "model", label: "assets.filter3d" },
] as const satisfies readonly { type: MediaTypeFilter; label: StaticMessageKey }[];

/** Search by name and a type filter, above a bin of more than one file. */
export function MediaFilterBar({ filter, hasModels, onChange }: {
	filter: MediaFilter;
	/** The 3D type shows (see offersModels). */
	hasModels: boolean;
	onChange: (filter: Pick<MediaFilter, "query" | "type">) => void;
}) {
	const { t } = useI18n();
	return (
		<div className="flex flex-wrap items-center gap-1.5 px-2 pb-2">
			<Input
				type="search"
				size="sm"
				placeholder={t("assets.searchMedia")}
				aria-label={t("assets.searchMediaLabel")}
				value={filter.query}
				onChange={(event) => onChange({ query: event.target.value, type: filter.type })}
				showClearIcon
				onClear={() => onChange({ query: "", type: filter.type })}
				className="w-full"
				containerClassName="min-w-32 flex-1"
			/>
			<ToggleGroup
				type="single"
				size="sm"
				value={filter.type}
				// Choosing the type that is on again keeps it (one type is always chosen).
				onValueChange={(value) => {
					const chosen = MEDIA_TYPE_FILTERS.find(({ type }) => type === value);
					if (chosen) onChange({ query: filter.query, type: chosen.type });
				}}
				aria-label={t("assets.filterType")}
				// Wraps under the search in a narrow panel instead of being cut off at its edge.
				className="max-w-full flex-wrap justify-start gap-0.5"
			>
				{MEDIA_TYPE_FILTERS.filter(({ type }) => type !== "model" || hasModels).map(({ type, label }) => (
					<ToggleGroupItem key={type} value={type} className="h-7 px-2 text-xs">
						{t(label)}
					</ToggleGroupItem>
				))}
			</ToggleGroup>
		</div>
	);
}
