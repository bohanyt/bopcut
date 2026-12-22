export interface FontOption {
	value: string;
	label: string;
	category: "system" | "google" | "custom";
	weights?: number[];
	hasClassName?: boolean;
}

export interface GoogleFontMeta {
	family: string;
	category: string;
}

export interface FontAtlasEntry {
	x: number;
	y: number;
	w: number;
	ch: number;
	s: string[];
}

export interface FontAtlas {
	fonts: Record<string, FontAtlasEntry>;
}

/** A face text is drawn in: its family, bold (700) or regular (400), italic or upright. */
export interface FontUse {
	family: string;
	bold: boolean;
	italic: boolean;
	/**
	 * The letters past Latin-1 it draws, each once (none: left out). Google Fonts serves a family in a file per
	 * script, and hundreds for Japanese, Chinese or Korean: only the Latin one comes without asking for the others.
	 */
	letters?: string;
}
