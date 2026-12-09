// Free images from Wikimedia Commons for agents, with no account or key: a search that lists each image's
// size, license and author (on Commons itself, or the lead images of Wikipedia articles), and a download of
// one image (at most `width` pixels wide) into AGENT_FILES_ROOT/retrieved/web/ through the same checked web
// download as a dropped image. Node only: used by the agent API route and the images CLI.
import { Cancelled, checkCancelled } from "./jobs";
import { fetchPublic, readCapped } from "./net";
import { type RetrievalDeps, type RetrievedFile, fetchWebFile } from "./server";
import { RetrievalError } from "./server-errors";

const API = "https://commons.wikimedia.org/w/api.php";
const USER_AGENT = "bopcut-media-search/1.0";
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;
const FIELDS = "LicenseShortName|LicenseUrl|Artist|Credit|AttributionRequired|ImageDescription";
/** Picture types the editor reads; others (TIFF, for example) are fetched as Commons' JPEG rendering. */
const READABLE = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const DEFAULT_WIDTH = 2560;
const MAX_WIDTH = 4096;
const MAX_LIMIT = 50;
const BUSY_WAIT_MS = 1500;

/** One image found: `ref` (its file title) gets it; `credit` is a line to credit it with. */
export type CommonsImage = {
	ref: string;
	title: string;
	width: number;
	height: number;
	mime: string;
	previewUrl: string;
	pageUrl: string;
	license: string;
	licenseUrl?: string;
	author?: string;
	description?: string;
	attributionRequired: boolean;
	credit: string;
};

type ImageInfo = {
	width?: number; height?: number; mime?: string; url?: string; thumburl?: string; descriptionurl?: string;
	extmetadata?: Record<string, { value?: unknown } | undefined>;
};
type Page = { title?: string; index?: number; missing?: boolean; imageinfo?: ImageInfo[]; pageimage?: string; fullurl?: string };

/** A Wikipedia article whose lead image a result is. */
export type WikipediaImage = CommonsImage & { article: { title: string; url: string } };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Text of a bit of Commons HTML: tags dropped, entities decoded, spaces collapsed. */
export function plainText(html: unknown): string {
	if (typeof html !== "string") return "";
	return html
		.replace(/<[^>]*>/g, " ")
		.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
			if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
			const value = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
			return Number.isFinite(value) && value > 0 && value < 0x110000 ? String.fromCodePoint(value) : "";
		})
		.replace(/\s+/g, " ")
		.trim();
}

/** A Commons file link without the tracking query Commons adds to it. */
function cleanUrl(value: unknown): string | undefined {
	if (typeof value !== "string" || !URL.canParse(value)) return undefined;
	const url = new URL(value);
	if (url.protocol !== "https:") return undefined;
	for (const key of [...url.searchParams.keys()]) if (key.startsWith("utm_")) url.searchParams.delete(key);
	return url.toString();
}

function imageOf(page: Page): CommonsImage | null {
	const info = page.imageinfo?.[0];
	const meta = (key: string) => plainText(info?.extmetadata?.[key]?.value);
	if (!page.title || !info?.width || !info.height || !info.mime?.startsWith("image/") || info.mime === "image/svg+xml") return null;
	const previewUrl = cleanUrl(info.thumburl) ?? cleanUrl(info.url);
	const pageUrl = cleanUrl(info.descriptionurl);
	if (!previewUrl || !pageUrl) return null;
	const license = meta("LicenseShortName") || "see the file page";
	const author = meta("Artist").slice(0, 200) || undefined;
	const description = meta("ImageDescription").slice(0, 300) || undefined;
	return {
		ref: page.title,
		title: page.title.replace(/^File:/, "").replace(/\.[a-z0-9]{2,5}$/i, ""),
		width: info.width, height: info.height, mime: info.mime, previewUrl, pageUrl, license,
		...(cleanUrl(meta("LicenseUrl")) && { licenseUrl: cleanUrl(meta("LicenseUrl")) }),
		...(author && { author }),
		...(description && { description }),
		attributionRequired: meta("AttributionRequired") !== "false",
		credit: `${author ?? "Unknown author"}, ${license}, via Wikimedia Commons`,
	};
}

type Deps = Pick<RetrievalDeps, "fetchImpl" | "env" | "signal">;

const askCommons = (params: Record<string, string>, deps: Deps) =>
	askWiki(API, "Wikimedia Commons", { prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiextmetadatafilter: FIELDS, ...params }, deps);

/** The pages a MediaWiki API (`api`, named `site` in errors) answers for a query. */
async function askWiki(api: string, site: string, params: Record<string, string>, deps: Deps, retries = 1): Promise<Page[]> {
	const url = `${api}?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params })}`;
	let answer: { query?: { pages?: Page[] }; error?: { info?: string } };
	try {
		const res = await fetchPublic(url, { headers: { "User-Agent": USER_AGENT, "Api-User-Agent": USER_AGENT }, fetchImpl: deps.fetchImpl, env: deps.env, timeoutMs: 20_000, signal: deps.signal });
		if (!res.ok) {
			await res.body?.cancel();
			throw new RetrievalError(`${site} answered ${res.status}`);
		}
		answer = JSON.parse((await readCapped(res, MAX_ANSWER_BYTES)).toString("utf8"));
	} catch (error) {
		checkCancelled(deps.signal, "image search");
		if (error instanceof RetrievalError) throw error;
		throw new RetrievalError(`could not reach ${site}: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (answer.error) {
		const reason = answer.error.info ?? "unknown error";
		// Commons' search sheds load now and then ("Search is currently too busy"): asked again once, a moment later.
		if (retries > 0 && /busy|try again/i.test(reason)) {
			await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
			checkCancelled(deps.signal, "image search");
			return askWiki(api, site, params, deps, retries - 1);
		}
		throw new RetrievalError(`${site} refused the request: ${reason}`);
	}
	return answer.query?.pages ?? [];
}

/** Images on Wikimedia Commons for `query`, most relevant first (photos and other pictures, no SVG). */
export async function searchCommons(query: string, { limit = 12, ...deps }: Pick<RetrievalDeps, "fetchImpl" | "env" | "signal"> & { limit?: number }): Promise<CommonsImage[]> {
	const pages = await askCommons({
		generator: "search", gsrsearch: `${query} filetype:bitmap`, gsrnamespace: "6", gsrlimit: String(limit), iiurlwidth: "640",
	}, deps);
	return pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map(imageOf).filter((image): image is CommonsImage => !!image);
}

/** A Wikipedia language edition: `en`, `id`, `simple`, `zh-yue`. */
export const WIKIPEDIA_LANGUAGE = /^[a-z]{2,12}(-[a-z]{2,10})?$/;

/**
 * The lead images of the Wikipedia articles found for `query` (in the `lang` edition), in the order of the
 * articles: often the clearest picture of a person, place or thing. Only freely licensed images kept on
 * Commons are listed (an article's non-free image is left out), each with its article.
 */
export async function searchWikipedia(query: string, { limit = 12, lang = "en", ...deps }: Deps & { limit?: number; lang?: string }): Promise<WikipediaImage[]> {
	if (!WIKIPEDIA_LANGUAGE.test(lang)) throw new RetrievalError("lang must be a Wikipedia language code such as en or id");
	const articles = (await askWiki(`https://${lang}.wikipedia.org/w/api.php`, "Wikipedia", {
		generator: "search", gsrsearch: query, gsrnamespace: "0", gsrlimit: String(limit),
		prop: "pageimages|info", piprop: "name", pilicense: "free", inprop: "url",
	}, deps)).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
	const fileOf = (article: Page) => article.pageimage ? `File:${article.pageimage.replace(/_/g, " ")}` : undefined;
	const files = [...new Set(articles.map(fileOf).filter((file): file is string => !!file))];
	if (!files.length) return [];
	const images = new Map((await askCommons({ titles: files.join("|"), iiurlwidth: "640" }, deps))
		.filter((page) => !page.missing).map((page) => [page.title, imageOf(page)] as const));
	const seen = new Set<string>();
	return articles.flatMap((article) => {
		const file = fileOf(article);
		const image = file ? images.get(file) : undefined;
		const url = cleanUrl(article.fullurl);
		if (!image || !article.title || !url || seen.has(image.ref)) return [];
		seen.add(image.ref);
		return [{ ...image, article: { title: article.title, url } }];
	});
}

/**
 * One Commons image (`ref`, its file title) saved for drafts, at most `width` pixels wide: the original when
 * it is that small and a type the editor reads, otherwise Commons' rendering at that width.
 */
export async function getCommonsImage(ref: string, { width = DEFAULT_WIDTH, ...deps }: RetrievalDeps & { width?: number }): Promise<RetrievedFile & { credit: string; image: CommonsImage }> {
	const pages = await askCommons({ titles: ref, iiurlwidth: String(width) }, deps);
	const page = pages.find((candidate) => candidate.title === ref) ?? pages[0];
	const image = page && !page.missing ? imageOf(page) : null;
	const info = page?.imageinfo?.[0];
	if (!image || !info) throw new RetrievalError(`no image ${ref} on Wikimedia Commons`);
	const original = image.width <= width && READABLE.has(image.mime) ? cleanUrl(info.url) : undefined;
	const link = original ?? cleanUrl(info.thumburl);
	if (!link) throw new RetrievalError(`Wikimedia Commons gave no link for ${ref}`);
	const file = await fetchWebFile(link, deps);
	// The file page is where its license and author are: the place to credit.
	return { ...file, name: image.title, source: { ...file.source, pageUrl: image.pageUrl }, credit: image.credit, image };
}

/**
 * Body of POST /api/agent/images: `{kind:"search", query, limit?, source?: "commons" | "wikipedia", lang?}` or
 * `{kind:"get", ref, width?}`.
 */
export async function handleImages(body: unknown, deps: RetrievalDeps): Promise<{ status: number; body: unknown }> {
	const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	try {
		checkCancelled(deps.signal, "preparation");
		if (input.kind === "search") {
			const query = typeof input.query === "string" ? input.query.trim() : "";
			if (!query || query.length > 300) return { status: 400, body: { error: "query must be 1 to 300 characters" } };
			const limit = input.limit === undefined ? undefined : Number(input.limit);
			if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_LIMIT)) return { status: 400, body: { error: `limit must be a whole number from 1 to ${MAX_LIMIT}` } };
			const source = input.source ?? "commons";
			if (source !== "commons" && source !== "wikipedia") return { status: 400, body: { error: 'source must be "commons" or "wikipedia"' } };
			if (input.lang !== undefined && (source !== "wikipedia" || typeof input.lang !== "string" || !WIKIPEDIA_LANGUAGE.test(input.lang))) {
				return { status: 400, body: { error: "lang is a Wikipedia language code such as en or id, for source wikipedia" } };
			}
			const results = source === "wikipedia"
				? await searchWikipedia(query, { ...deps, limit, lang: input.lang as string | undefined })
				: await searchCommons(query, { ...deps, limit });
			return { status: 200, body: { results } };
		}
		if (input.kind === "get") {
			const ref = input.ref;
			if (typeof ref !== "string" || !/^File:[^|#<>[\]{}\n\r]{1,240}$/.test(ref)) return { status: 400, body: { error: "ref must be a file title from a search, such as \"File:Red Panda.JPG\"" } };
			const width = input.width === undefined ? undefined : Number(input.width);
			if (width !== undefined && !(Number.isInteger(width) && width >= 64 && width <= MAX_WIDTH)) return { status: 400, body: { error: `width must be a whole number of pixels from 64 to ${MAX_WIDTH}` } };
			return { status: 200, body: await getCommonsImage(ref, { ...deps, width }) };
		}
		return { status: 400, body: { error: 'kind must be "search" or "get"' } };
	} catch (error) {
		if (error instanceof RetrievalError) return { status: error instanceof Cancelled ? 499 : 502, body: { error: error.message } };
		throw error;
	}
}
