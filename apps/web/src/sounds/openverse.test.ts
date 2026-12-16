import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Runner } from "@/retrieval/server";
import { handleMusic } from "./music-server";
import { OPENVERSE_AUDIO, OPENVERSE_BUSY, openverseSearchUrl, parseOpenverseSound } from "./openverse";
import { clearLibraryIndex, handleSfx } from "./sfx-server";

const ID = "eab8a6e2-0ac8-4615-9e0d-ebde30523783";
const SONG_ID = "1b2c3d4e-0000-4000-8000-00000000abcd";
const LONG_ID = "1b2c3d4e-0000-4000-8000-00000000ffff";

/** An Openverse audio result, shaped like the API's. */
const result = (overrides: Record<string, unknown> = {}) => ({
	id: ID,
	title: "Deep Whoosh #1",
	foreign_landing_url: "https://freesound.org/people/Kinoton/sounds/351256",
	url: "https://cdn.freesound.org/previews/351/351256_2247456-hq.mp3",
	creator: "Kinoton",
	license: "by",
	license_version: "4.0",
	license_url: "https://creativecommons.org/licenses/by/4.0/",
	category: null,
	filetype: "mp3",
	tags: [{ name: "whoosh" }, { name: "swoosh" }],
	attribution: '"Deep Whoosh #1" by Kinoton is licensed under CC BY 4.0. To view a copy of this license, visit https://creativecommons.org/licenses/by/4.0/.',
	mature: false,
	duration: 3155,
	...overrides,
});

describe("Openverse results", () => {
	test("a result keeps its licence, creator and credit line; its length is in seconds", () => {
		expect(parseOpenverseSound(result(), "sfx")).toEqual({
			ref: ID,
			name: "Deep Whoosh #1",
			tags: ["whoosh", "swoosh"],
			duration: 3.155,
			previewUrl: "https://cdn.freesound.org/previews/351/351256_2247456-hq.mp3",
			pageUrl: "https://freesound.org/people/Kinoton/sounds/351256",
			credit: {
				license: "CC BY 4.0",
				licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
				creator: "Kinoton",
				attributionRequired: true,
				shareAlike: false,
				credit: '"Deep Whoosh #1" by Kinoton is licensed under CC BY 4.0. To view a copy of this license, visit https://creativecommons.org/licenses/by/4.0/.',
			},
		});
		expect(parseOpenverseSound(result({ license: "by-sa" }))?.credit).toMatchObject({ license: "CC BY-SA 4.0", attributionRequired: true, shareAlike: true });
		expect(parseOpenverseSound(result({ license: "cc0", license_version: "1.0" }))?.credit).toMatchObject({ license: "CC0 1.0", attributionRequired: false, shareAlike: false });
		expect(parseOpenverseSound(result({ license: "pdm", license_version: "1.0" }))?.credit.license).toBe("Public Domain Mark 1.0");
		// With no credit line from Openverse, one is made from the title, creator, licence and page.
		expect(parseOpenverseSound(result({ attribution: null }))?.credit.credit).toBe(
			'"Deep Whoosh #1" by Kinoton, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), https://freesound.org/people/Kinoton/sounds/351256',
		);
	});

	test("licences that forbid commercial use or changes, mature results and results without a file are left out", () => {
		for (const license of ["by-nc", "by-nd", "by-nc-sa", "by-nc-nd", "sampling+", "nc-sampling+", ""]) {
			expect(parseOpenverseSound(result({ license }))).toBeNull();
		}
		expect(parseOpenverseSound(result({ mature: true }))).toBeNull();
		expect(parseOpenverseSound(result({ url: "javascript:alert(1)" }))).toBeNull();
		expect(parseOpenverseSound(result({ id: "../../etc" }))).toBeNull();
		// Songs are not sound effects, and sound effects are not songs.
		expect(parseOpenverseSound(result({ category: "music" }), "sfx")).toBeNull();
		expect(parseOpenverseSound(result({ category: "sound_effect" }), "sfx")).not.toBeNull();
		expect(parseOpenverseSound(result(), "music")).toBeNull();
		expect(parseOpenverseSound(result({ category: "music" }), "music")).not.toBeNull();
	});

	test("the search asks Openverse for allowed licences only, with no mature results, at most 20 a page", () => {
		const sfx = new URL(openverseSearchUrl("deep whoosh", "sfx", 50));
		expect(sfx.origin + sfx.pathname).toBe(OPENVERSE_AUDIO);
		expect(Object.fromEntries(sfx.searchParams)).toEqual({ q: "deep whoosh", license: "cc0,pdm,by,by-sa", page_size: "20", mature: "false" });
		expect(new URL(openverseSearchUrl("piano", "music", 5)).searchParams.get("category")).toBe("music");
		expect(new URL(openverseSearchUrl("piano", "music", 5)).searchParams.get("page_size")).toBe("5");
	});
});

describe("Openverse in the sound and music libraries", () => {
	let root: string;
	let fetched: string[];
	let ffmpegRuns: number;
	let detail: Record<string, unknown>;
	let searchStatus: number;
	const env = { BOPENCUT_ALLOW_PRIVATE_URLS: "1", BOPENCUT_SFX_DIRS: "", BOPENCUT_MUSIC_DIRS: "" }; // fake fetch: no DNS check
	const runner: Runner = async (_command, args) => {
		ffmpegRuns++;
		if (args.includes("volumedetect")) return { stdout: "", stderr: "[Parsed_volumedetect_0] max_volume: -6.5 dB\n" };
		await fs.writeFile(args.at(-1) as string, "normalized");
		return { stdout: "", stderr: "" };
	};
	const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
	const fetchImpl = (async (url: string | URL | Request) => {
		const u = String(url);
		fetched.push(u);
		if (u.startsWith(`${OPENVERSE_AUDIO}?`)) {
			if (searchStatus !== 200) return json({ detail: "throttled" }, searchStatus);
			const params = new URL(u).searchParams;
			// The first hit is always one that is left out (a song among effects, a song that is too long).
			const results = params.get("category") === "music"
				? [
					result({ id: LONG_ID, title: "Long piano", category: "music", duration: 3_600_000 }),
					result({ id: SONG_ID, title: "Le piano", category: "music", license: "by-sa", duration: 122000, url: "https://prod-1.storage.jamendo.com/?trackid=1&format=mp32", filetype: "mp32" }),
				]
				: [result({ id: "1b2c3d4e-0000-4000-8000-000000000002", title: "Whoosh song", category: "music" }), result(), result({ id: "1b2c3d4e-0000-4000-8000-000000000001", title: "Not for sale", license: "by-nc" })];
			return json({ result_count: results.length, results: results.slice(0, Number(params.get("page_size"))) });
		}
		if (u === `${OPENVERSE_AUDIO}${ID}/`) return json(detail);
		if (u === `${OPENVERSE_AUDIO}${LONG_ID}/`) return json(result({ id: LONG_ID, title: "Long piano", category: "music", duration: 3_600_000 }));
		if (u === `${OPENVERSE_AUDIO}${SONG_ID}/`) return json(result({ id: SONG_ID, title: "Le piano", category: "music", license: "by-sa", url: "https://prod-1.storage.jamendo.com/?trackid=1&format=mp32", filetype: "mp32" }));
		if (u.startsWith("https://cdn.freesound.org/") || u.startsWith("https://prod-1.storage.jamendo.com/")) {
			return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
		}
		return json({ detail: "Not found." }, 404);
	}) as typeof fetch;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "openverse-root-"));
		fetched = [];
		ffmpegRuns = 0;
		detail = result();
		searchStatus = 200;
		clearLibraryIndex();
	});
	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	test("sound effects: a search lists only allowed licences; a busy Openverse is reported, not thrown", async () => {
		const deps = { filesRoot: root, env, fetchImpl };
		const search = await handleSfx({ kind: "search", query: "whoosh", sources: ["openverse"] }, deps);
		expect(search.status).toBe(200);
		const { results, errors } = search.body as { results: { source: string; ref: string; name: string; credit: { license: string } }[]; errors: unknown[] };
		expect(errors).toEqual([]);
		expect(results.map(({ source, ref, name, credit }) => [source, ref, name, credit.license])).toEqual([["openverse", ID, "Deep Whoosh #1", "CC BY 4.0"]]);
		searchStatus = 429;
		const busy = await handleSfx({ kind: "search", query: "whoosh", sources: ["openverse"] }, deps);
		expect(busy.body).toEqual({ results: [], errors: [{ source: "openverse", error: OPENVERSE_BUSY }] });
	});

	test("sound effects: a get reads the record from Openverse, saves the sound once with its credit, and the library keeps it", async () => {
		const deps = { filesRoot: root, env, fetchImpl, runner };
		const got = await handleSfx({ kind: "get", source: "openverse", ref: ID, name: "Caller's name", pageUrl: "https://evil.example/" }, deps);
		expect(got.status).toBe(200);
		const file = got.body as { path: string; name: string; source: string; pageUrl: string; credit: { credit: string; attributionRequired: boolean }; cached: boolean };
		expect(file.path).toBe(`sfx/openverse/${ID}.asset/${ID}.m4a`);
		// The name and page are Openverse's own, never the caller's.
		expect(file).toMatchObject({ name: "Deep Whoosh #1", source: "openverse", pageUrl: "https://freesound.org/people/Kinoton/sounds/351256", cached: false });
		expect(file.credit).toMatchObject({ attributionRequired: true, credit: expect.stringContaining("Kinoton") });
		expect(await fs.readFile(path.join(root, file.path), "utf8")).toBe("normalized");
		expect(ffmpegRuns).toBe(2);
		// Saved once: a second get reads it back with its credit, without asking Openverse again.
		fetched = [];
		const again = (await handleSfx({ kind: "get", source: "openverse", ref: ID.toUpperCase() }, deps)).body as typeof file;
		expect(again).toEqual({ ...file, cached: true });
		expect(fetched).toEqual([]);
		// From now on it is in the library, found by its title, with its credit.
		const library = (await handleSfx({ kind: "search", query: "deep whoosh", sources: ["library"] }, deps)).body as { results: { ref: string; name: string; credit?: unknown }[] };
		expect(library.results).toHaveLength(1);
		expect(library.results[0]).toMatchObject({ name: "Deep Whoosh #1", credit: file.credit });
		const fromLibrary = (await handleSfx({ kind: "get", source: "library", ref: library.results[0].ref }, deps)).body;
		expect(fromLibrary).toMatchObject({ path: file.path, source: "library", credit: file.credit, cached: true });
	});

	test("sound effects: a record whose licence is not allowed, or a reference that is not an Openverse id, is refused", async () => {
		const deps = { filesRoot: root, env, fetchImpl, runner };
		detail = result({ license: "by-nc" });
		const refused = await handleSfx({ kind: "get", source: "openverse", ref: ID }, deps);
		expect(refused.status).toBe(502);
		expect((refused.body as { error: string }).error).toContain("licence");
		expect(fetched.some((u) => u.startsWith("https://cdn.freesound.org/"))).toBe(false);
		const invalid = await handleSfx({ kind: "get", source: "openverse", ref: "../../secret" }, deps);
		expect(invalid).toEqual({ status: 502, body: { error: "invalid Openverse reference" } });
		// Nothing was saved.
		expect(await fs.readdir(path.join(root, "sfx", "openverse")).catch(() => [])).toEqual([]);
	});

	test("music: songs from Openverse's music category, too-long songs left out; a fetched song keeps its credit", async () => {
		const deps = { filesRoot: root, env: { ...env, BOPENCUT_MUSIC_MAX_SECONDS: "900" }, fetchImpl, runner };
		const search = (await handleMusic({ kind: "search", query: "piano", sources: ["openverse"] }, deps)).body as { results: { ref: string; duration: number; credit: { shareAlike: boolean } }[] };
		expect(search.results.map(({ ref, duration }) => [ref, duration])).toEqual([[SONG_ID, 122]]);
		expect(search.results[0].credit.shareAlike).toBe(true);
		expect(new URL(fetched[0]).searchParams.get("category")).toBe("music");
		const song = (await handleMusic({ kind: "get", source: "openverse", ref: SONG_ID }, deps)).body;
		expect(song).toMatchObject({ path: `music/openverse/${SONG_ID}.asset/${SONG_ID}.m4a`, name: "Le piano", source: "openverse", uploader: "Kinoton", credit: { license: "CC BY-SA 4.0", shareAlike: true }, cached: false });
		// A song longer than the limit is refused on get too, before it is downloaded.
		fetched = [];
		const long = await handleMusic({ kind: "get", source: "openverse", ref: LONG_ID }, deps);
		expect(long.status).toBe(502);
		expect((long.body as { error: string }).error).toContain("longer than 900 s");
		expect(fetched).toEqual([`${OPENVERSE_AUDIO}${LONG_ID}/`]);
	});

	test("find: a first hit that is left out does not hide the ones below it", async () => {
		const sfx = await handleSfx({ kind: "find", query: "whoosh", sources: ["openverse"] }, { filesRoot: root, env, fetchImpl, runner });
		expect(sfx.status).toBe(200);
		expect(sfx.body).toMatchObject({ name: "Deep Whoosh #1", source: "openverse" });
		const music = await handleMusic({ kind: "find", query: "piano", sources: ["openverse"] }, { filesRoot: root, env: { ...env, BOPENCUT_MUSIC_MAX_SECONDS: "900" }, fetchImpl, runner });
		expect(music.status).toBe(200);
		expect(music.body).toMatchObject({ name: "Le piano", source: "openverse" });
	});

	test("a saved sound in a library folder outside the files root keeps its credit when it is copied in", async () => {
		const folder = await fs.mkdtemp(path.join(os.tmpdir(), "openverse-folder-"));
		try {
			const credit = parseOpenverseSound(result())?.credit;
			await fs.writeFile(path.join(folder, "whoosh.m4a"), "sound");
			await fs.writeFile(path.join(folder, "whoosh.json"), JSON.stringify({ name: "Deep Whoosh #1", credit }));
			const deps = { filesRoot: root, env: { ...env, BOPENCUT_SFX_DIRS: folder }, fetchImpl, runner };
			const found = (await handleSfx({ kind: "search", query: "deep whoosh", sources: ["library"] }, deps)).body as { results: { ref: string; credit?: unknown }[] };
			expect(found.results[0].credit).toEqual(credit);
			const first = (await handleSfx({ kind: "get", source: "library", ref: found.results[0].ref }, deps)).body as { path: string; credit?: unknown; cached: boolean };
			expect(first).toMatchObject({ source: "library", credit, cached: false });
			expect(first.path).toStartWith("sfx/library/");
			// The copy carries its sidecar, so it is listed with its credit as well.
			const sidecar = JSON.parse(await fs.readFile(path.join(root, first.path.replace(/\.m4a$/, ".json")), "utf8"));
			expect(sidecar).toEqual({ name: "Deep Whoosh #1", credit });
			const again = (await handleSfx({ kind: "get", source: "library", ref: found.results[0].ref }, deps)).body;
			expect(again).toMatchObject({ path: first.path, credit, cached: true });
		} finally {
			await fs.rm(folder, { recursive: true, force: true });
		}
	});

	test("an odd file type falls back to the file's content type", async () => {
		detail = result({ filetype: "constructor" });
		const got = (await handleSfx({ kind: "get", source: "openverse", ref: ID }, { filesRoot: root, env: { ...env, BOPENCUT_SFX_NORMALIZE: "off" }, fetchImpl, runner })).body as { path: string };
		expect(got.path).toBe(`sfx/openverse/${ID}.asset/${ID}.mp3`);
	});
});
