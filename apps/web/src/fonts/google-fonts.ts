import type { FontAtlas, FontUse } from "@/fonts/types";
import { SYSTEM_FONTS } from "@/fonts/system-fonts";
import { loadCustomFamilies, loadCustomFontList } from "@/fonts/custom-fonts";
import { SHIPPED_FACES } from "@/fonts/shipped-fonts";

const GOOGLE_FONTS_CSS = "https://fonts.googleapis.com/css2";
const FONT_ATLAS_PATH = "/fonts/font-atlas.json";
/** The font files that come with bopcut. */
const SHIPPED_FONTS_PATH = "/fonts/text/";
/** How long a render (an export, agent frames) waits for its text's fonts before it draws without them. */
export const FONT_WAIT_MS = 10_000;

type Face = { weight: number; italic: boolean };
/** Faces asked for and in (family key, weight, italic), and the requests still on their way. */
const loadedFaces = new Set<string>();
const loadingFaces = new Map<string, Promise<void>>();
/**
 * Italics counted as in without being asked for: with no atlas to say whether a family has italics, only
 * its upright faces are requested. They are asked for again once an atlas is read.
 */
const guessedFaces = new Set<string>();

function forgetGuessedFaces(): void {
	for (const id of guessedFaces) loadedFaces.delete(id);
	guessedFaces.clear();
}
/** The letters past Latin-1 that are in, by face. */
const loadedLetters = new Map<string, Set<string>>();
const loadListeners = new Set<() => void>();

/** Calls `listener` each time a font finished loading, so text drawn with its fallback is drawn again. */
export function subscribeFontLoads(listener: () => void): () => void {
	loadListeners.add(listener);
	return () => loadListeners.delete(listener);
}

let fontLoads = 0;
/** How often letters became available: a text drawn before may look different when drawn now. */
export const fontLoadCount = (): number => fontLoads;

function fontsLoaded(): void {
	fontLoads++;
	for (const listener of [...loadListeners]) listener();
}

let cachedAtlas: FontAtlas | null = null;
let atlasFetchPromise: Promise<FontAtlas | null> | null = null;
/** The atlas's family names by lower case, built once per atlas. */
let atlasFamilies: { atlas: FontAtlas; names: Map<string, string> } | null = null;

function encodeGoogleFontsFamily(family: string): string {
	return family.replace(/ /g, "+");
}

export function getCachedFontAtlas(): FontAtlas | null {
	return cachedAtlas;
}

/** Forgets the atlas so it is fetched again (the picker's Retry); fonts already loaded stay loaded. */
export function clearFontAtlasCache(): void {
	cachedAtlas = null;
	atlasFetchPromise = null;
	forgetGuessedFaces();
}

/** Forgets which fonts were loaded (tests). */
export function forgetLoadedFonts(): void {
	loadedFaces.clear();
	loadingFaces.clear();
	guessedFaces.clear();
	loadedLetters.clear();
}

/** CSS matches family names without regard to case: one request per family, with the atlas's spelling. */
function familyKey(family: string): string {
	return family.toLowerCase();
}

function faceId({ key, face }: { key: string; face: Face }): string {
	return `${key}|${face.weight}|${face.italic ? "i" : ""}`;
}

export function loadFontAtlas(): Promise<FontAtlas | null> {
	if (cachedAtlas) return Promise.resolve(cachedAtlas);
	if (atlasFetchPromise) return atlasFetchPromise;

	atlasFetchPromise = fetch(FONT_ATLAS_PATH)
		.then(async (response) => {
			if (!response.ok) {
				atlasFetchPromise = null;
				return null;
			}
			const data: FontAtlas | null = await response.json();
			// Some other answer in its place (a proxy's page, say) is no atlas.
			if (!data?.fonts) {
				atlasFetchPromise = null;
				return null;
			}
			// The picker's sprite sheets are not fetched here: its rows load the ones they show.
			cachedAtlas = data;
			forgetGuessedFaces();
			return data;
		})
		.catch(() => {
			atlasFetchPromise = null;
			return null;
		});

	return atlasFetchPromise;
}

/** Those of these families that text cannot be drawn in here: neither bopcut nor the workspace has them. None while the list of fonts cannot be read. */
export async function unavailableFonts(families: readonly string[]): Promise<string[]> {
	const system = new Set([...SYSTEM_FONTS].map(familyKey));
	const others = families.filter((family) => !system.has(familyKey(family)));
	if (others.length === 0) return [];
	const [atlas, own] = await Promise.all([loadFontAtlas(), loadCustomFontList()]);
	const custom = new Set(own.map(({ family }) => familyKey(family)));
	return atlas ? others.filter((family) => !custom.has(familyKey(family)) && !atlasFamilyName(atlas, familyKey(family))) : [];
}

function atlasFamilyName(atlas: FontAtlas | null, key: string): string | undefined {
	if (!atlas) return undefined;
	if (atlasFamilies?.atlas !== atlas) {
		atlasFamilies = { atlas, names: new Map(Object.keys(atlas.fonts).map((name) => [familyKey(name), name])) };
	}
	return atlasFamilies.names.get(key);
}

/** Each face once, upright before italic and lighter before bolder: the order the CSS API asks for. */
function sortedFaces(faces: Face[]): Face[] {
	const seen = new Map(faces.map((face) => [`${face.italic ? 1 : 0},${face.weight}`, face]));
	return [...seen.values()].sort((a, b) => Number(a.italic) - Number(b.italic) || a.weight - b.weight);
}

/**
 * The faces to request for `family` out of the wanted ones. The Google Fonts CSS API refuses a request for
 * a face the family lacks (a 700 of a one-weight display font, or any italic of a family without italics),
 * so the atlas's style list decides: a missing italic is asked for upright (the browser slants it), a
 * missing weight is left out. Without an atlas entry the weights are requested upright.
 */
export function fontFaces({ family, faces, atlas = cachedAtlas }: {
	family: string;
	faces: Face[];
	atlas?: FontAtlas | null;
}): Face[] {
	const styles = atlas?.fonts[family]?.s;
	if (!styles?.length) return sortedFaces(faces.map(({ weight }) => ({ weight, italic: false })));
	const available = new Set(styles);
	const has = ({ weight, italic }: Face) => available.has(`${weight}${italic ? "i" : ""}`);
	const found = sortedFaces(faces.flatMap((face) => {
		if (has(face)) return [face];
		const upright = { weight: face.weight, italic: false };
		return has(upright) ? [upright] : [];
	}));
	if (found.length) return found;
	// None of the wanted weights: take the family's first upright style (or its first style).
	const fallback = styles.find((style) => !style.endsWith("i")) ?? styles[0];
	const weight = Number.parseInt(fallback, 10);
	return Number.isFinite(weight) ? [{ weight, italic: fallback.endsWith("i") }] : sortedFaces(faces.map((face) => ({ weight: face.weight, italic: false })));
}

function fontQuery(faces: { weight: number; italic: boolean }[]): string {
	if (!faces.some(({ italic }) => italic)) return `wght@${faces.map(({ weight }) => weight).join(";")}`;
	return `ital,wght@${faces.map(({ weight, italic }) => `${italic ? 1 : 0},${weight}`).join(";")}`;
}

/** A family's regular and bold, upright and italic where it has them (a font picked, a style's font). */
function allFaces(weights: number[]): Face[] {
	return weights.flatMap((weight) => [{ weight, italic: false }, { weight, italic: true }]);
}

/** Loads a Google font's regular and bold faces (and their italics) once; see loadFaces. */
export function loadFullFont({
	family,
	weights = [400, 700],
}: {
	family: string;
	weights?: number[];
}): Promise<void> {
	return loadFaces({ family, faces: allFaces(weights) });
}

/**
 * Loads faces of a Google font once each: a face already in costs nothing, one on its way is waited for
 * (concurrent calls share the request), and the rest go in one request. A failed one is retried next time.
 */
function loadFaces({ family, faces }: { family: string; faces: Face[] }): Promise<void> {
	const key = familyKey(family);
	const waits = new Set<Promise<void>>();
	const missing: Face[] = [];
	for (const face of faces) {
		const id = faceId({ key, face });
		if (loadedFaces.has(id)) continue;
		const running = loadingFaces.get(id);
		if (running) waits.add(running);
		else if (!missing.some((other) => faceId({ key, face: other }) === id)) missing.push(face);
	}
	if (missing.length) {
		const task = requestFaces({ family, key, wanted: missing }).finally(() => {
			for (const face of missing) {
				const id = faceId({ key, face });
				if (loadingFaces.get(id) === task) loadingFaces.delete(id);
			}
		});
		for (const face of missing) loadingFaces.set(faceId({ key, face }), task);
		waits.add(task);
	}
	if (waits.size === 0) return Promise.resolve();
	return Promise.all(waits).then(() => undefined);
}

function facesLoaded({ family, faces }: { family: string; faces: Face[] }): boolean {
	const key = familyKey(family);
	return faces.every((face) => loadedFaces.has(faceId({ key, face })));
}

/** Takes a face from the files that come with bopcut, every character they have: whether they have it. */
async function loadShippedFace({ family, face: { weight, italic } }: { family: string; face: Face }): Promise<boolean> {
	const shipped = SHIPPED_FACES.find((face) => face.family === family && face.weight === weight && face.italic === italic);
	if (!shipped || typeof FontFace === "undefined") return false;
	const parts = shipped.files.map(({ name, range }) => new FontFace(family, `url("${SHIPPED_FONTS_PATH}${name}") format("woff2")`, {
		weight: String(weight), style: italic ? "italic" : "normal", unicodeRange: range, display: "swap",
	}));
	try {
		await Promise.all(parts.map((part) => part.load()));
	} catch {
		// Google Fonts is asked for it instead.
		return false;
	}
	for (const part of parts) document.fonts.add(part);
	return true;
}

const cssFont = (family: string, { weight, italic }: Face) => `${italic ? "italic " : ""}${weight} 16px "${family.replace(/"/g, '\\"')}"`;

/**
 * Loads the files of a face that hold these letters. Without it, a canvas draws them in a fallback font while
 * the browser starts to fetch the file: an export would keep that. Whether they came.
 */
async function loadLetters({ family, face, letters }: { family: string; face: Face; letters: string }): Promise<boolean> {
	const id = faceId({ key: familyKey(family), face });
	const known = loadedLetters.get(id) ?? new Set<string>();
	const missing = [...letters].filter((letter) => !known.has(letter));
	if (!missing.length) return true;
	let files: FontFace[];
	try {
		files = await document.fonts.load(cssFont(family, face), missing.join(""));
	} catch {
		return false;
	}
	for (const letter of missing) known.add(letter);
	loadedLetters.set(id, known);
	// No file has them: the fallback is what they are drawn in.
	if (files.length) fontsLoaded();
	return true;
}

/** Asks Google Fonts for faces of a family, in one request: whether they came. */
async function requestGoogleFaces({ name, faces }: { name: string; faces: Face[] }): Promise<boolean> {
	const url = `${GOOGLE_FONTS_CSS}?family=${encodeGoogleFontsFamily(name)}:${fontQuery(faces)}&display=swap`;
	const link = document.createElement("link");
	link.rel = "stylesheet";
	link.href = url;
	document.head.appendChild(link);
	const loaded = await new Promise<boolean>((resolve) => {
		link.addEventListener("load", () => resolve(true), { once: true });
		link.addEventListener("error", () => resolve(false), { once: true });
	});
	if (!loaded) {
		link.remove();
		return false;
	}
	await Promise.all(
		faces.map((face) => document.fonts.load(cssFont(name, face))),
	);
	return true;
}

async function requestFaces({ family, key, wanted }: { family: string; key: string; wanted: Face[] }): Promise<void> {
	const atlas = await loadFontAtlas();
	const name = atlasFamilyName(atlas, key) ?? family;
	const faces = fontFaces({ family: name, faces: wanted, atlas });
	const shipped = await Promise.all(faces.map((face) => loadShippedFace({ family: name, face })));
	const others = faces.filter((_, index) => !shipped[index]);
	const missing = others.length > 0 && !(await requestGoogleFaces({ name, faces: others })) ? others : [];
	if (missing.length === faces.length) return;
	const known = !!atlas?.fonts[name]?.s?.length;
	for (const face of wanted) {
		// Its own face did not come, though another of the family did.
		const [drawn] = fontFaces({ family: name, faces: [face], atlas });
		if (missing.some(({ weight, italic }) => weight === drawn.weight && italic === drawn.italic)) continue;
		const id = faceId({ key, face });
		loadedFaces.add(id);
		// The atlas said which faces the family lacks; without it, an italic not requested is a guess.
		if (!known && !faces.some(({ weight, italic }) => weight === face.weight && italic === face.italic)) guessedFaces.add(id);
	}
	fontsLoaded();
}

/**
 * Loads the fonts text uses: the workspace's own font files first (never asked of Google Fonts), then
 * Google fonts; system fonts need no loading. `fonts` are the faces text is drawn in, and only those are
 * downloaded; a family in `families` gets its regular and bold faces (for text whose weight is not known
 * yet, such as a style about to be applied).
 */
export async function loadFonts({ families = [], fonts = [] }: { families?: string[]; fonts?: FontUse[] }): Promise<void> {
	await loadFontsChecked({ families, fonts });
}

/** Loads the fonts as loadFonts does: whether every one of them is in (false: some text draws in a fallback). */
export async function loadFontsChecked({
	families = [],
	fonts = [],
}: {
	families?: string[];
	fonts?: FontUse[];
}): Promise<boolean> {
	// One request per family for all the faces it is asked for.
	const wanted = new Map<string, { family: string; faces: Face[] }>();
	const lettered: { family: string; face: Face; letters: string }[] = [];
	const want = ({ family, faces }: { family: string; faces: Face[] }) => {
		if (SYSTEM_FONTS.has(family)) return;
		const entry = wanted.get(familyKey(family));
		if (entry) entry.faces.push(...faces);
		else wanted.set(familyKey(family), { family, faces: [...faces] });
	};
	for (const family of families) want({ family, faces: allFaces([400, 700]) });
	for (const { family, bold, italic, letters } of fonts) {
		const face = { weight: bold ? 700 : 400, italic };
		want({ family, faces: [face] });
		if (letters && !SYSTEM_FONTS.has(family)) lettered.push({ family, face, letters });
	}
	if (wanted.size === 0) return true;
	const { custom, loaded, complete } = await loadCustomFamilies([...wanted.values()].map(({ family }) => family));
	if (loaded) fontsLoaded();
	const googleFonts = [...wanted.values()].filter(({ family }) => !custom.has(familyKey(family)));
	await Promise.all(googleFonts.map((use) => loadFaces(use)));
	const lettersIn = await Promise.all(lettered.map((use) =>
		custom.has(familyKey(use.family)) || (facesLoaded({ family: use.family, faces: [use.face] }) && loadLetters(use))));
	return complete && lettersIn.every(Boolean) && googleFonts.every((use) => facesLoaded(use));
}
