import { CUSTOM_FONTS_PATH, customFontUrl, type CustomFont } from "./custom-font-types";

/**
 * The workspace's own font files (`AGENT_WORKSPACE/fonts`). The list is fetched once per page and again
 * only after a font is added; each file becomes a FontFace that loads when text uses its family.
 */
let list: Promise<CustomFont[]> | null = null;
/** The registered face of each file, by file name. */
const registered = new Map<string, { version: number; family: string; face: FontFace }>();

function isCustomFont(value: unknown): value is CustomFont {
	if (!value || typeof value !== "object") return false;
	const font = value as Record<string, unknown>;
	return typeof font.family === "string" && font.family.length > 0 && typeof font.file === "string" &&
		typeof font.weight === "number" && (font.style === "normal" || font.style === "italic") &&
		typeof font.version === "number";
}

/** Forgets the list and the faces (tests). */
export function forgetCustomFonts(): void {
	list = null;
	for (const { face } of registered.values()) document.fonts?.delete(face);
	registered.clear();
}

/** The workspace's font files; `refresh` fetches the list again (after one was added). */
export function loadCustomFontList({ refresh = false }: { refresh?: boolean } = {}): Promise<CustomFont[]> {
	if (typeof document === "undefined" || typeof FontFace === "undefined") return Promise.resolve([]);
	if (list && !refresh) return list;
	const request = fetch(CUSTOM_FONTS_PATH, { cache: "no-store" })
		.then(async (response) => (response.ok ? await response.json() : []))
		.then((body: unknown) => {
			const fonts = Array.isArray(body) ? body.filter(isCustomFont) : [];
			register(fonts);
			return fonts;
		})
		.catch(() => {
			// Asked again next time (the server was restarting, say).
			if (list === request) list = null;
			return [] as CustomFont[];
		});
	list = request;
	return request;
}

function register(fonts: CustomFont[]) {
	const files = new Set(fonts.map((font) => font.file));
	for (const [file, { face }] of registered) {
		if (files.has(file)) continue;
		document.fonts.delete(face);
		registered.delete(file);
	}
	for (const font of fonts) {
		const known = registered.get(font.file);
		if (known?.version === font.version && known.family === font.family) continue;
		if (known) document.fonts.delete(known.face);
		// The family is taken as it is (quotes would become part of the name).
		const face = new FontFace(font.family, `url("${customFontUrl(font)}")`, {
			weight: String(font.weight),
			style: font.style,
		});
		document.fonts.add(face);
		registered.set(font.file, { version: font.version, family: font.family, face });
	}
}

/** The families of the workspace's font files, each once, in list order. */
export function customFamilies(fonts: readonly CustomFont[]): string[] {
	const seen = new Map<string, string>();
	for (const font of fonts) if (!seen.has(font.family.toLowerCase())) seen.set(font.family.toLowerCase(), font.family);
	return [...seen.values()];
}

/**
 * Loads the faces of the requested families that are workspace fonts, and says which families those
 * were (lower case) and whether a face finished loading just now.
 */
export async function loadCustomFamilies(families: readonly string[]): Promise<{ custom: Set<string>; loaded: boolean; complete: boolean }> {
	const fonts = await loadCustomFontList();
	const wanted = new Set(families.map((family) => family.toLowerCase()));
	const custom = new Set<string>();
	const faces: FontFace[] = [];
	for (const font of fonts) {
		const key = font.family.toLowerCase();
		if (!wanted.has(key)) continue;
		custom.add(key);
		const face = registered.get(font.file)?.face;
		if (face && face.status !== "loaded") faces.push(face);
	}
	const results = await Promise.allSettled(faces.map((face) => face.load()));
	const complete = fonts.every((font) => !wanted.has(font.family.toLowerCase()) || registered.get(font.file)?.face.status === "loaded");
	return { custom, loaded: results.some((result) => result.status === "fulfilled"), complete };
}

/** Adds a font file to the workspace and returns it as listed, or throws with the server's reason. */
export async function addCustomFontFile(file: File): Promise<CustomFont> {
	const form = new FormData();
	form.append("file", file, file.name);
	const response = await fetch(CUSTOM_FONTS_PATH, { method: "POST", body: form });
	const body = (await response.json().catch(() => null)) as unknown;
	if (!response.ok || !isCustomFont(body)) {
		const reason = body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
			? (body as { error: string }).error
			: `HTTP ${response.status}`;
		throw new Error(reason);
	}
	await loadCustomFontList({ refresh: true });
	return body;
}
