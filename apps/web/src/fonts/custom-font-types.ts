/** A font file from the workspace's `fonts` folder, as the editor lists it. */
export interface CustomFont {
	/** The family text uses to pick it (`fontFamily`). */
	family: string;
	weight: number;
	style: "normal" | "italic";
	/** The file's name in the folder. */
	file: string;
	/** Changes when the file is replaced, so a browser does not keep the old one. */
	version: number;
}

export const CUSTOM_FONTS_PATH = "/api/agent/fonts";

export function customFontUrl(font: Pick<CustomFont, "file" | "version">): string {
	return `${CUSTOM_FONTS_PATH}/${encodeURIComponent(font.file)}?v=${font.version}`;
}
