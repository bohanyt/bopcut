"use client";

// Pictures from the web without an API key: a search opens Google Images in a new tab with the chosen
// filters, and the person drags a picture back (see web-drop.ts). Google pages cannot be embedded.
import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n/provider";

/** The filters offered, each a Google Images filter (`tbs`); they combine. */
export const WEB_IMAGE_FILTERS = [
	{ key: "highRes", label: "webSearch.highRes", filter: "isz:l" },
	{ key: "transparent", label: "webSearch.transparent", filter: "ic:trans" },
	{ key: "gif", label: "webSearch.gif", filter: "itp:animated" },
] as const;
export type WebImageFilter = (typeof WEB_IMAGE_FILTERS)[number]["key"];
const DEFAULT_FILTERS: WebImageFilter[] = ["highRes"];
const STORAGE_KEY = "web-image-search-filters";

/** A Google Images search for the words, with the chosen filters. */
export function googleImagesUrl(query: string, filters: readonly WebImageFilter[]): string {
	const params = new URLSearchParams({ q: query.trim(), udm: "2" });
	const tbs = WEB_IMAGE_FILTERS.filter(({ key }) => filters.includes(key)).map(({ filter }) => filter).join(",");
	if (tbs) params.set("tbs", tbs);
	return `https://www.google.com/search?${params}`;
}

/** The filters chosen last time in this browser (a convenience: the defaults when unknown). */
function readFilters(): WebImageFilter[] {
	try {
		const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
		if (Array.isArray(stored)) return WEB_IMAGE_FILTERS.map(({ key }) => key).filter((key) => stored.includes(key));
	} catch {
		// No storage here: the defaults.
	}
	return DEFAULT_FILTERS;
}

function saveFilters(filters: WebImageFilter[]) {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(filters));
	} catch {
		// Not kept: fine, it is only the last choice.
	}
}

/**
 * A search field: type and press Enter to open Google Images in a new tab. The filters show once there are
 * words, under the field, so an unused search takes one line of the bin and nothing moves on a click.
 */
export function WebImageSearch() {
	const { t } = useI18n();
	const [query, setQuery] = useState("");
	const [filters, setFilters] = useState<WebImageFilter[]>(readFilters);
	const ready = query.trim() !== "";
	return (
		<form
			role="search"
			className="flex flex-col gap-1.5 pb-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (ready) window.open(googleImagesUrl(query, filters), "_blank", "noopener,noreferrer");
			}}
		>
			<div className="flex gap-1">
				<Input
					type="search"
					aria-label={t("webSearch.label")}
					placeholder={t("webSearch.placeholder")}
					className="h-8 text-sm"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
				/>
				<Button type="submit" variant="outline" size="icon" className="size-8 shrink-0" disabled={!ready} aria-label={t("webSearch.open")}>
					<HugeiconsIcon icon={Search01Icon} className="size-4" />
				</Button>
			</div>
			{ready && (
				<>
					<ToggleGroup
						type="multiple"
						variant="outline"
						size="sm"
						className="justify-start"
						aria-label={t("webSearch.filters")}
						value={filters}
						onValueChange={(next) => {
							const chosen = WEB_IMAGE_FILTERS.map(({ key }) => key).filter((key) => next.includes(key));
							setFilters(chosen);
							saveFilters(chosen);
						}}
					>
						{WEB_IMAGE_FILTERS.map(({ key, label }) => (
							<ToggleGroupItem
								key={key}
								value={key}
								data-web-filter={key}
								className="h-7 flex-1 px-2 text-xs data-[state=on]:border-primary data-[state=on]:text-foreground"
							>
								{t(label)}
							</ToggleGroupItem>
						))}
					</ToggleGroup>
					<p className="text-muted-foreground text-xs">{t("webSearch.hint")}</p>
				</>
			)}
		</form>
	);
}
