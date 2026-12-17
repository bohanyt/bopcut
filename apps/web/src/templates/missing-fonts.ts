import { unavailableFonts } from "@/fonts/google-fonts";
import type { createTranslator } from "@/i18n/translate";

/** Says which fonts of a template bopcut does not have here, if any: its texts are drawn in another one. */
export async function missingFontsText(fonts: readonly string[], t: ReturnType<typeof createTranslator>): Promise<string | undefined> {
	const missing = await unavailableFonts(fonts);
	return missing.length ? t("template.fontMissing", { font: missing.join(", ") }) : undefined;
}
