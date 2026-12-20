import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { DEFAULT_EXPORT_OPTIONS } from "./defaults";
import { EXPORT_FORMAT_VALUES, EXPORT_QUALITY_VALUES, LARGER_EXPORT_SIZES, type ExportFormat, type ExportPace, type ExportQuality } from "./index";
import { DEFAULT_GIF_OPTIONS, GIF_FRAME_RATES, readGifOptions, type GifOptions } from "./gif";

/** Loudness targets (LUFS) the export popover offers. */
export const EXPORT_LOUDNESS_TARGETS = [-14, -16] as const;

/** What the person last chose in the export popover, for every project: they describe the upload, not the edit. */
export interface ExportChoices {
	format: ExportFormat;
	quality: ExportQuality;
	includeAudio: boolean;
	/** The video's shorter side; unset exports at the canvas size. */
	size?: number;
	/** Integrated loudness (LUFS) to bring the audio to; unset keeps the mix as it is. */
	loudness?: number;
	/** The GIF's width, frame rate, loop and colours, for format `gif`. */
	gif: GifOptions;
	/** Keep my computer usable: `gentle` pauses after each frame. The person's own export is `fast` unless they choose it. */
	pace: ExportPace;
}

interface ExportChoicesState extends ExportChoices {
	choose: (choice: Partial<ExportChoices>) => void;
}

const DEFAULT_CHOICES: ExportChoices = {
	format: DEFAULT_EXPORT_OPTIONS.format,
	quality: DEFAULT_EXPORT_OPTIONS.quality,
	includeAudio: DEFAULT_EXPORT_OPTIONS.includeAudio,
	gif: DEFAULT_GIF_OPTIONS,
	pace: "fast",
};

const isOneOf = <T>(values: readonly T[], value: unknown): value is T => values.includes(value as T);

/** Saved choices, each one bopcut still offers; anything else is the default. */
export function readExportChoices(saved: unknown): ExportChoices {
	const value = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
	return {
		format: isOneOf(EXPORT_FORMAT_VALUES, value.format) ? value.format : DEFAULT_CHOICES.format,
		quality: isOneOf(EXPORT_QUALITY_VALUES, value.quality) ? value.quality : DEFAULT_CHOICES.quality,
		includeAudio: typeof value.includeAudio === "boolean" ? value.includeAudio : DEFAULT_CHOICES.includeAudio,
		// Kept while a smaller canvas doesn't offer it (offeredExportSize), so it is back when the canvas is.
		...(isOneOf(LARGER_EXPORT_SIZES, value.size) ? { size: value.size } : {}),
		...(isOneOf(EXPORT_LOUDNESS_TARGETS, value.loudness) ? { loudness: value.loudness } : {}),
		gif: readGifChoice(value.gif),
		pace: value.pace === "gentle" ? "gentle" : "fast",
	};
}

/**
 * Saved GIF choices: a frame rate the popover no longer offers is the default. Any width is kept (a canvas's
 * own width is offered too); the popover takes the widest it offers up to it (offeredGifWidth).
 */
function readGifChoice(saved: unknown): GifOptions {
	const gif = readGifOptions(saved);
	return { ...gif, fps: isOneOf(GIF_FRAME_RATES, gif.fps) ? gif.fps : DEFAULT_GIF_OPTIONS.fps };
}

/** Written only when the person changes a choice. Agent exports use their own options, not these. */
export const createExportChoicesStore = (
	getStorage: () => StateStorage = () => window.localStorage,
) => create<ExportChoicesState>()(
	persist(
		(set) => ({
			...DEFAULT_CHOICES,
			choose: (choice) => set(choice),
		}),
		{
			name: "export-choices",
			version: 1,
			storage: createJSONStorage(getStorage),
			partialize: ({ format, quality, includeAudio, size, loudness, gif, pace }): ExportChoices =>
				({ format, quality, includeAudio, size, loudness, gif, pace }),
			merge: (persisted, current) => ({ ...current, size: undefined, loudness: undefined, ...readExportChoices(persisted) }),
		},
	),
);

export const useExportChoicesStore = createExportChoicesStore();
