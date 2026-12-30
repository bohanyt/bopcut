// Freely licensed pictures from Wikimedia Commons, and the lead pictures of Wikipedia's articles, without an account or
// a key (`media.find`, and `media.add` with "ref"). Which licences are good for a video that is cut and may earn money is
// said here: the public domain, CC0, CC BY and CC BY-SA. A file whose licence nobody can read is left out.
import { fetchPublic } from "./public.js";
import { Refusal } from "./refusal.js";

const cant = (why) => new Refusal("call", why);
/** Some sites answer nobody who does not say what asks. Nothing of the person or the computer is in it. */
const CLIENT = { "user-agent": "video-editor/1.0", accept: "application/json" };
const MOST = 50;
const WIDEST = 4096;
/** What a file may be to be taken as it is. Of any other the site draws one. */
const WHOLE = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const NOT_THERE = 'This is no picture on Commons. Send "ref" as media.find answers it.';
const LANGUAGE = /^[a-z]{2,3}(-[a-z-]{2,12})?$/;
const SITES = { commons: "https://commons.wikimedia.org", wikipedia: (language) => `https://${language}.wikipedia.org` };

/** The only hosts that are asked, also when one sends on to another. */
export const isWikimedia = (host) => ["commons", "upload", "thumb"].some((name) => host === `${name}.wikimedia.org`) || (host.endsWith(".wikipedia.org") && LANGUAGE.test(host.slice(0, -".wikipedia.org".length)));

const SIGNS = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** The words of a piece of a web page, on one line. */
const plain = (html) =>
	String(html ?? "")
		.replace(/<[^>]*>/g, " ")
		.replace(/&(?:#(\d{1,6})|(\w{2,6}));/g, (all, number, name) => (number ? String.fromCodePoint(Math.min(Number(number), 0x10ffff)) : (SIGNS[name] ?? all)))
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 200);

/** "cc0", "pdm", "by" or "by-sa"; null for one that a video may not use, or that says nothing. */
export function licenceOf(name) {
	const text = plain(name).toLowerCase();
	if (/^(public domain|pd\b|no restrictions)/.test(text)) return "pdm";
	const [, kind] = /^cc[ -]?(0|zero|by(?:-[a-z]+)*)(?=[\s-]|$)/.exec(text) ?? [];
	if (kind === "0" || kind === "zero") return "cc0";
	return kind === "by" || kind === "by-sa" ? kind : null;
}

/** The title of a file as Commons has it, "File:Red Panda.JPG". */
export function titleOf(ref) {
	const name = typeof ref === "string" ? ref.replace(/^file:/i, "").replaceAll("_", " ").trim() : "";
	if (!name || name.length > 240 || /[/\\|#<>[\]{}\p{Cc}]/u.test(name)) throw cant(NOT_THERE);
	return `File:${name}`;
}

export class Pictures {
	/** `links`: `{ lookup, anywhere }` as everywhere else; `anywhere` lets the checks stand in for the sites. */
	constructor({ links = {}, sites = SITES } = {}) {
		this.links = links;
		this.sites = sites;
	}

	/** Whether this host may be asked. */
	mayAsk = (host) => isWikimedia(host) || (!!this.links.anywhere && host === "127.0.0.1");

	/** `{ results: [{ ref, title, width, height, licence, licenceUrl, by, page }] }`, the best first. */
	async find(query, { from = "commons", lang = "en", limit = 12, signal } = {}) {
		if (!Number.isInteger(limit) || limit < 1 || limit > MOST) throw cant(`"limit" is how many pictures are listed, from 1 to ${MOST}.`);
		if (from === "commons") {
			// More are asked for than wanted: some have a licence that is no good here.
			const pages = await this.#ask(this.sites.commons, { generator: "search", gsrsearch: `${query} filetype:bitmap`, gsrnamespace: 6, gsrlimit: Math.min(MOST, limit * 2), ...ABOUT }, signal);
			return { results: pages.map((page) => this.#free(page)).filter(Boolean).slice(0, limit) };
		}
		if (typeof lang !== "string" || !LANGUAGE.test(lang)) throw cant('"lang" is the language of a Wikipedia, as "lang":"id". Left out it is "en".');
		const articles = await this.#ask(this.sites.wikipedia(lang), { generator: "search", gsrsearch: query, gsrnamespace: 0, gsrlimit: Math.min(MOST, limit * 2), prop: "pageimages", piprop: "name", pilimit: MOST }, signal);
		const names = [...new Set(articles.map(({ pageimage }) => pageimage).filter(Boolean))].map((name) => `File:${name.replaceAll("_", " ")}`);
		if (!names.length) return { results: [] };
		// A lead picture that is not on Commons is none that is free.
		const pages = await this.#ask(this.sites.commons, { titles: names.join("|"), ...ABOUT }, signal);
		const free = new Map(pages.map((page) => [page.title, this.#free(page)]));
		return { results: names.map((name) => free.get(name)).filter(Boolean).slice(0, limit) };
	}

	/**
	 * Where one of them is, and whom to name: `{ url, credit, origin }`. One that is wider than `width` is drawn smaller by
	 * the site, in the size next to that.
	 */
	async whereIs(ref, width = 2560, { signal } = {}) {
		if (!Number.isInteger(width) || width < 1 || width > WIDEST) throw cant(`"width" is how wide the picture may be, from 1 to ${WIDEST}. Left out it is 2560.`);
		const title = titleOf(ref);
		const [page] = await this.#ask(this.sites.commons, { titles: title, ...ABOUT, iiurlwidth: width }, signal);
		const info = page?.imageinfo?.[0];
		if (!info) throw cant(NOT_THERE);
		const free = this.#free(page);
		if (!free) throw cant(`The licence of this picture (${plain(info.extmetadata?.LicenseShortName?.value) || "none"}) does not allow it in a video that is edited or earns money. Choose another one.`);
		const url = info.width <= width && WHOLE.includes(info.mime) ? info.url : info.thumburl;
		// What the site writes behind the "?" only counts who came from where.
		return { url: url.replace(/\?.*$/, ""), credit: { licence: free.licence, licenceUrl: free.licenceUrl, by: free.by, title: free.title, page: free.page }, origin: `commons ${page.title}` };
	}

	/** What is told of a file that a video may use, or null. */
	#free(page) {
		const info = page?.imageinfo?.[0];
		const about = info?.extmetadata ?? {};
		const licence = licenceOf(about.LicenseShortName?.value);
		if (!licence || !String(info.mime).startsWith("image/") || info.mime.includes("svg") || !(info.width > 0 && info.height > 0)) return null;
		return { ref: page.title, title: plain(page.title.replace(/^File:/, "").replace(/\.\w{3,4}$/, "")), width: info.width, height: info.height, licence, licenceUrl: plain(about.LicenseUrl?.value), by: plain(about.Artist?.value), page: plain(info.descriptionurl) };
	}

	/** The pages of an answer, in the order the site found them. A busy site is asked once more. */
	async #ask(site, fields, signal, isAgain = false) {
		const address = `${site}/w/api.php?${new URLSearchParams({ action: "query", format: "json", formatversion: 2, ...fields })}`;
		const again = () => new Promise((done) => setTimeout(done, this.links.anywhere ? 1 : 1500)).then(() => this.#ask(site, fields, signal, true));
		const busy = () => cant(`${new URL(site).hostname} is busy. Try again in a while.`);
		let bytes;
		try {
			({ bytes } = await fetchPublic(address, { ...this.links, mayAsk: this.mayAsk, signal, headers: CLIENT, most: 8 << 20 }));
		} catch (error) {
			if (error.status !== 429 && error.status !== 503) throw error;
			if (isAgain) throw busy();
			return again();
		}
		let said;
		try {
			said = JSON.parse(bytes.toString("utf8"));
		} catch {
			throw cant(`The answer of ${new URL(site).hostname} can't be read.`);
		}
		if (said.error) {
			if (isAgain) throw busy();
			return again();
		}
		return (said.query?.pages ?? []).filter((page) => !page.missing && !page.invalid).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
	}
}

/** What is asked about files. */
const ABOUT = { prop: "imageinfo", iiprop: "size|mime|url|extmetadata", iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist" };
