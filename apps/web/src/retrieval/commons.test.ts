import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { handleImages, plainText } from "./commons";

const env = { BOPENCUT_ALLOW_PRIVATE_URLS: "1" }; // fake fetch: no DNS check
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const UTM = "?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail";

/** A Commons file page answer, as the API gives it (formatversion 2). */
function page(title: string, index: number, info: Record<string, unknown>, meta: Record<string, string> = {}) {
	return {
		title, index, ns: 6,
		imageinfo: [{
			width: 3000, height: 2000, mime: "image/jpeg",
			url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${encodeURIComponent(title.slice(5))}${UTM}`,
			thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/x.jpg/960px-x.jpg${UTM}`,
			descriptionurl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`,
			...info,
			extmetadata: Object.fromEntries(Object.entries(meta).map(([key, value]) => [key, { value, source: "commons-desc-page" }])),
		}],
	};
}

let root: string;
const requests: { url: URL; headers: Headers }[] = [];
let answers: unknown[] = [];
const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
	const url = new URL(String(input));
	requests.push({ url, headers: new Headers(init?.headers) });
	if (url.hostname === "commons.wikimedia.org" || url.hostname.endsWith(".wikipedia.org")) return Response.json(answers.shift() ?? { query: { pages: [] } });
	return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
}) as typeof fetch;
const deps = () => ({ filesRoot: root, env, fetchImpl });

beforeAll(async () => {
	root = await mkdtemp(path.join(os.tmpdir(), "commons-"));
});
afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("free images from Wikimedia Commons (#13)", () => {
	test("plain text of Commons HTML", () => {
		expect(plainText('User <a href="//commons.wikimedia.org/wiki/User:A">Ann &amp; Bo</a> on <i>de</i>&#46;wiki &#x263A;')).toBe("User Ann & Bo on de .wiki ☺");
		expect(plainText(undefined)).toBe("");
	});

	test("a search lists pictures by relevance with their size, license, author and a credit line", async () => {
		requests.length = 0;
		answers = [{
			query: {
				pages: [
					page("File:Second.jpg", 2, {}, { LicenseShortName: "CC0", AttributionRequired: "false" }),
					page("File:First photo.jpg", 1, { width: 1024, height: 683 }, {
						LicenseShortName: "CC BY-SA 4.0", LicenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
						Artist: 'User <a href="//commons.wikimedia.org/wiki/User:Ann">Ann</a>', AttributionRequired: "true",
						ImageDescription: "A <i>red panda</i> in a zoo",
					}),
					page("File:Drawing.svg", 3, { mime: "image/svg+xml" }),
					page("File:Clip.webm", 4, { mime: "video/webm" }),
				],
			},
		}];
		const { status, body } = await handleImages({ kind: "search", query: "red panda", limit: 4 }, deps());
		expect(status).toBe(200);
		const { results } = body as { results: Record<string, unknown>[] };
		expect(results).toEqual([
			{
				ref: "File:First photo.jpg", title: "First photo", width: 1024, height: 683, mime: "image/jpeg",
				previewUrl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/x.jpg/960px-x.jpg",
				pageUrl: "https://commons.wikimedia.org/wiki/File%3AFirst%20photo.jpg",
				license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0", author: "User Ann",
				description: "A red panda in a zoo", attributionRequired: true, credit: "User Ann, CC BY-SA 4.0, via Wikimedia Commons",
			},
			expect.objectContaining({ ref: "File:Second.jpg", license: "CC0", attributionRequired: false, credit: "Unknown author, CC0, via Wikimedia Commons" }),
		]);
		const [{ url, headers }] = requests;
		expect(url.origin + url.pathname).toBe("https://commons.wikimedia.org/w/api.php");
		expect(url.searchParams.get("gsrsearch")).toBe("red panda filetype:bitmap");
		expect(url.searchParams.get("gsrnamespace")).toBe("6");
		expect(url.searchParams.get("gsrlimit")).toBe("4");
		expect(headers.get("user-agent")).toBe("bopcut-media-search/1.0");
	});

	test("get saves the original when it is small enough, else Commons' rendering, with its credit", async () => {
		requests.length = 0;
		answers = [{ query: { pages: [page("File:Small.png", 1, { width: 800, height: 600, mime: "image/png" }, { LicenseShortName: "CC0" })] } }];
		const small = await handleImages({ kind: "get", ref: "File:Small.png" }, deps());
		expect(small.status).toBe(200);
		expect(requests[0].url.searchParams.get("titles")).toBe("File:Small.png");
		expect(requests[0].url.searchParams.get("iiurlwidth")).toBe("2560");
		expect(requests[1].url.toString()).toBe("https://upload.wikimedia.org/wikipedia/commons/a/ab/Small.png");
		expect(small.body).toMatchObject({
			type: "image", mime: "image/jpeg", name: "Small", credit: "Unknown author, CC0, via Wikimedia Commons",
			source: { url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Small.png", pageUrl: "https://commons.wikimedia.org/wiki/File%3ASmall.png" },
			image: { ref: "File:Small.png", license: "CC0" },
		});
		const saved = (small.body as { path: string }).path;
		expect(saved).toStartWith("retrieved/web/");
		expect(new Uint8Array(await readFile(path.join(root, saved)))).toEqual(JPEG);

		// Wider than asked, or a TIFF the editor cannot read: Commons' JPEG rendering at that width.
		requests.length = 0;
		answers = [{ query: { pages: [page("File:Scan.tif", 1, { mime: "image/tiff", width: 1000 })] } }];
		await handleImages({ kind: "get", ref: "File:Scan.tif", width: 1280 }, deps());
		expect(requests[0].url.searchParams.get("iiurlwidth")).toBe("1280");
		expect(requests[1].url.toString()).toBe("https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/x.jpg/960px-x.jpg");

		answers = [{ query: { pages: [{ title: "File:Gone.jpg", missing: true }] } }];
		expect(await handleImages({ kind: "get", ref: "File:Gone.jpg" }, deps())).toEqual({ status: 502, body: { error: "no image File:Gone.jpg on Wikimedia Commons" } });
	});

	test("a busy search is asked again once; a refusal and bad requests say why", async () => {
		requests.length = 0;
		answers = [{ error: { code: "search-error", info: "Search is currently too busy. Please try again later." } }, { query: { pages: [page("File:A.jpg", 1, {})] } }];
		const again = await handleImages({ kind: "search", query: "cat" }, deps());
		expect((again.body as { results: unknown[] }).results).toHaveLength(1);
		expect(requests).toHaveLength(2);

		answers = [{ error: { info: "Invalid title" } }];
		expect(await handleImages({ kind: "search", query: "cat" }, deps())).toEqual({ status: 502, body: { error: "Wikimedia Commons refused the request: Invalid title" } });
		expect((await handleImages({ kind: "search", query: " " }, deps())).status).toBe(400);
		expect((await handleImages({ kind: "search", query: "cat", limit: 99 }, deps())).status).toBe(400);
		expect((await handleImages({ kind: "get", ref: "Red panda.jpg" }, deps())).status).toBe(400);
		expect((await handleImages({ kind: "get", ref: "File:A|File:B" }, deps())).status).toBe(400);
		expect((await handleImages({ kind: "get", ref: "File:A.jpg", width: 10 }, deps())).status).toBe(400);
		expect(await handleImages({ kind: "find" }, deps())).toEqual({ status: 400, body: { error: 'kind must be "search" or "get"' } });
	});
	test("Wikipedia: the lead images of the articles found, free ones on Commons only, each with its article", async () => {
		requests.length = 0;
		const article = (title: string, index: number, pageimage?: string) =>
			({ title, index, ns: 0, ...(pageimage && { pageimage }), fullurl: `https://id.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}` });
		answers = [
			{ query: { pages: [
				article("Panda raksasa", 3, "Giant.jpg"),
				article("Panda merah", 1, "Red_Panda_(1).jpg"),
				article("Kebun binatang", 2, "Red_Panda_(1).jpg"),
				article("Tanpa gambar", 4),
			] } },
			{ query: { pages: [
				page("File:Red Panda (1).jpg", 0, {}, { LicenseShortName: "CC0", AttributionRequired: "false" }),
				{ title: "File:Giant.jpg", missing: true },
			] } },
		];
		const found = await handleImages({ kind: "search", query: "panda merah", source: "wikipedia", lang: "id", limit: 4 }, deps());
		expect(found.status).toBe(200);
		const results = (found.body as { results: { ref: string; license: string; article: { title: string; url: string } }[] }).results;
		expect(results.map(({ ref, license, article }) => ({ ref, license, article }))).toEqual([
			{ ref: "File:Red Panda (1).jpg", license: "CC0", article: { title: "Panda merah", url: "https://id.wikipedia.org/wiki/Panda_merah" } },
		]);
		const [search, files] = requests.map((request) => request.url);
		expect(search.hostname).toBe("id.wikipedia.org");
		expect(Object.fromEntries(["gsrsearch", "gsrlimit", "prop", "pilicense"].map((key) => [key, search.searchParams.get(key)])))
			.toEqual({ gsrsearch: "panda merah", gsrlimit: "4", prop: "pageimages|info", pilicense: "free" });
		expect(files.hostname).toBe("commons.wikimedia.org");
		expect(files.searchParams.get("titles")).toBe("File:Red Panda (1).jpg|File:Giant.jpg");
		for (const bad of [{ source: "flickr" }, { lang: "id" }, { source: "wikipedia", lang: "id.example.com" }]) {
			expect((await handleImages({ kind: "search", query: "panda", ...bad }, deps())).status).toBe(400);
		}
	});
});
