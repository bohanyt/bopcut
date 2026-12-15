import { type KeyboardEvent, useId, useRef } from "react";
import { useI18n } from "@/i18n/provider";
import { Label } from "@/components/ui/label";
import { useIsMobile } from "@/hooks/use-mobile";
import { presetCardStyle } from "@/text/preset-card-style";
import { useDefaultTextPresetName } from "@/text/default-preset";
import { loadTextPresets, type TextStylePreset } from "@/text/presets";
import { FONT_WAIT_MS } from "@/fonts/google-fonts";
import { waitAtMost } from "@/utils/abort";
import { useCaptionChoicesStore } from "@/subtitles/caption-choices-store";
import { cn } from "@/utils/ui";

interface Tile {
	/** The preset's name, or null for the default (the default text preset, or plain text when none is set). */
	key: string | null;
	label: string;
	preset: TextStylePreset | null;
}

/** The tiles in order: the default first, then each other saved preset. */
export function captionStyleTiles({
	presets,
	defaultPreset,
	plainLabel,
	defaultMark,
}: {
	presets: TextStylePreset[];
	defaultPreset: TextStylePreset | null;
	plainLabel: string;
	defaultMark: string;
}): Tile[] {
	const first: Tile = defaultPreset
		? { key: null, label: `${defaultPreset.name} ${defaultMark}`, preset: defaultPreset }
		: { key: null, label: plainLabel, preset: null };
	return [first, ...presets.filter(({ name }) => name !== defaultPreset?.name).map((preset) => ({ key: preset.name, label: preset.name, preset }))];
}

/**
 * The text preset the captions made or imported in the Captions panel take (#1723): the chosen one, read
 * again so a style edited since applies, or undefined for the default text preset (the chosen one was
 * deleted, or none was chosen). When the read fails or takes longer than FONT_WAIT_MS, the one the panel shows.
 */
export async function chosenCaptionPreset(shown: TextStylePreset[]): Promise<TextStylePreset | undefined> {
	const name = useCaptionChoicesStore.getState().captionStyle;
	if (!name) return undefined;
	let fresh = null as TextStylePreset[] | null;
	const read = loadTextPresets().then(
		(list) => { fresh = list; },
		(error) => console.error("Failed to load text presets:", error),
	);
	await waitAtMost(read, FONT_WAIT_MS);
	return (fresh ?? shown).find((preset) => preset.name === name);
}

const NEXT_KEYS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * Caption style: the saved text presets as tiles, each in its own look, the default one first and chosen
 * unless another is. The choice is kept for every project; captions with a style of their own (a styled
 * subtitle file) keep theirs. Shown only when there is more than one to choose from.
 */
export function CaptionStyleTiles({ presets }: { presets: TextStylePreset[] }) {
	const { t } = useI18n();
	const labelId = useId();
	const isMobile = useIsMobile();
	const defaultName = useDefaultTextPresetName();
	const chosen = useCaptionChoicesStore((state) => state.captionStyle);
	const setChosen = useCaptionChoicesStore((state) => state.setCaptionStyle);
	const tileRefs = useRef<(HTMLButtonElement | null)[]>([]);
	// The default's look as the list has it (current after a save here). A default whose preset is gone is
	// plain text, as captions made with it are.
	const defaultPreset = defaultName ? (presets.find(({ name }) => name === defaultName) ?? null) : null;
	const tiles = captionStyleTiles({ presets, defaultPreset, plainLabel: t("text.default"), defaultMark: t("text.defaultMark") });
	if (tiles.length < 2) return null;
	const selected = Math.max(0, tiles.findIndex(({ key }) => key !== null && key === chosen));

	const choose = (index: number) => {
		setChosen(tiles[index].key);
		tileRefs.current[index]?.focus();
	};
	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const step = NEXT_KEYS[event.key];
		const next = step ? (index + step + tiles.length) % tiles.length : event.key === "Home" ? 0 : event.key === "End" ? tiles.length - 1 : -1;
		if (next < 0) return;
		event.preventDefault();
		choose(next);
	};

	return (
		<div className="flex flex-col gap-2">
			<Label id={labelId}>{t("captions.style")}</Label>
			<div
				role="radiogroup"
				aria-labelledby={labelId}
				className={cn("grid gap-2", isMobile && "grid-cols-2")}
				style={isMobile ? undefined : { gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}
				data-caption-styles
			>
				{tiles.map((tile, index) => (
					<button
						key={tile.key ?? ""}
						ref={(node) => {
							tileRefs.current[index] = node;
						}}
						type="button"
						role="radio"
						aria-checked={index === selected}
						aria-label={tile.label}
						tabIndex={index === selected ? 0 : -1}
						onClick={() => choose(index)}
						onKeyDown={(event) => onKeyDown(event, index)}
						data-caption-style={tile.key ?? ""}
						className={cn(
							"focus-visible:ring-ring flex aspect-video flex-col items-center justify-center overflow-hidden rounded border-2 p-1 outline-none focus-visible:ring-2",
							// A dark surface whatever the theme, as captions sit on video: white text stays visible.
							tile.preset ? "bg-neutral-800" : "bg-accent",
							index === selected ? "border-primary" : "border-transparent",
						)}
					>
						<span
							className={cn("line-clamp-2 rounded-sm px-1 text-center leading-tight break-words select-none", tile.preset ? "text-base" : "text-sm")}
							style={tile.preset ? presetCardStyle(tile.preset) : undefined}
						>
							{tile.preset?.name ?? tile.label}
						</span>
						{tile.key === null && tile.preset && <span className="text-[10px] text-white/70 select-none">{t("text.defaultMark")}</span>}
					</button>
				))}
			</div>
		</div>
	);
}
