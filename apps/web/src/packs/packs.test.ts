import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleCli } from "@/agent/cli-api";
import { GET, POST } from "@/app/api/agent/presets/route";
import { MUSIC_LIBRARY } from "@/sounds/music-server";
import { clearLibraryIndex, handleSfx, libraryRoots } from "@/sounds/sfx-server";
import { validateManifest } from "./folders";
import { frontMatter, listPacks, readPackPresets } from "./packs";

let workspace: string;
const write = async (rel: string, content: string) => {
	const file = path.join(workspace, rel);
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, content);
};

beforeEach(async () => {
	workspace = await fs.mkdtemp(path.join(os.tmpdir(), "packs-"));
	clearLibraryIndex();
	await write("packs/shorts/pack.json", JSON.stringify({ name: "Short-form basics", license: "CC BY 4.0", retired: ["old-hook"], extra: true }));
	await write("packs/shorts/skills/hook/SKILL.md", "---\r\nname: hook\r\ndescription: >\r\n  Open with the payoff\r\n  in one second.\r\n---\r\n# Hook\r\n");
	await write("packs/shorts/skills/channel-look/SKILL.md", "---\nkind: style\n---\n# Look\n\nBig yellow captions,\none word at a time.\n");
	await write("packs/shorts/skills/old-hook/SKILL.md", "---\nname: old-hook\n---\nOld.");
	await write("packs/shorts/presets/bold.json", JSON.stringify({ name: "Bold", style: { fontSize: 12 } }));
	await write("packs/shorts/presets/broken.json", JSON.stringify({ name: "Broken", style: { nope: 1 } }));
	await write("packs/shorts/presets/bad-motion.json", JSON.stringify({ name: "Bad motion", style: {}, animation: { in: "spin" } }));
	await write("packs/shorts/sfx/whoosh-fast.wav", "wav");
	await write("packs/shorts/music/calm/loop.mp3", "mp3");
	await write("packs/shorts/fonts/Display.otf", "otf");
	await write("packs/shorts/fonts/old/Display.ttf", "ttf");
	await write("packs/shorts/Stray.woff2", "woff2");
	await write("packs/shorts/tools/setup.sh", "echo hi");
	await write("packs/shorts/cover.psd", "layers");
	await write("packs/shorts/README.md", "# Short-form basics");
	await write("packs/shorts/LICENSE", "CC BY 4.0");
	await write("packs/loose/skills/x/SKILL.md", "no manifest");
	await write("packs/broken/pack.json", "{nope");
	await write("packs/nameless/pack.json", JSON.stringify({ description: "no name" }));
	await write("packs/Bad Name!/pack.json", JSON.stringify({ name: "Bad" }));
});

afterEach(async () => {
	await fs.rm(workspace, { recursive: true, force: true });
});

describe("packs", () => {
	test("lists skills, presets and sounds, and reports what is not used", async () => {
		const { packs, problems } = await listPacks({ AGENT_WORKSPACE: workspace });
		expect(packs.map((pack) => pack.id)).toEqual(["shorts"]);
		expect(problems).toEqual([
			{ file: "Bad Name!", problem: "a pack folder name uses letters, digits, '.', '_' and '-' only (at most 64)" },
			{ file: "broken/pack.json", problem: "pack.json is not valid JSON" },
			{ file: "loose", problem: "no pack.json, so this folder is not a pack" },
			{ file: "nameless/pack.json", problem: 'pack.json needs a "name"' },
		]);
		const [pack] = packs;
		expect(pack).toMatchObject({ name: "Short-form basics", license: "CC BY 4.0", retired: ["old-hook"], presets: ["shorts: Bold"], sounds: { sfx: 1, music: 1 }, fonts: 1 });
		expect("extra" in pack).toBe(false);
		expect(pack.skills.map(({ name, description, kind }) => ({ name, description, kind }))).toEqual([
			{ name: "channel-look", description: "Big yellow captions, one word at a time.", kind: "style" },
			{ name: "hook", description: "Open with the payoff in one second.", kind: "technique" },
		]);
		expect(pack.skills[1].file).toBe(path.join(workspace, "packs", "shorts", "skills", "hook", "SKILL.md"));
		expect(pack.retiredSkills.map((skill) => skill.name)).toEqual(["old-hook"]);
		const ignored = Object.fromEntries(pack.ignored.map(({ file, problem }) => [file, problem]));
		expect(ignored["tools/setup.sh"]).toBe("code files are never run");
		expect(ignored["cover.psd"]).toBe("not a file packs use");
		expect(ignored["fonts/old/Display.ttf"]).toBe("fonts are read from the pack's fonts/ folder only");
		expect(ignored["Stray.woff2"]).toBe("fonts are read from the pack's fonts/ folder only");
		expect(ignored["presets/broken.json"]).toStartWith("not a text preset");
		expect(ignored["presets/bad-motion.json"]).toStartWith("not a text preset");
		expect(pack.templates).toEqual([]);
		expect(ignored["README.md"]).toBeUndefined();
		expect(ignored.LICENSE).toBeUndefined();
	});

	test("the agent CLI reads them from the editor server", async () => {
		const answer = await handleCli(new Request("http://127.0.0.1:3000/api/agent/cli/packs"), "packs", workspace);
		expect(answer.status).toBe(200);
		const body = (await answer.json()) as { dir: string; packs: { id: string }[] };
		expect(body.dir).toBe(path.join(workspace, "packs"));
		expect(body.packs.map((pack) => pack.id)).toEqual(["shorts"]);
	});

	test("no packs folder lists nothing", async () => {
		const empty = await fs.mkdtemp(path.join(os.tmpdir(), "packs-empty-"));
		try {
			expect(await listPacks({ AGENT_WORKSPACE: empty })).toEqual({ dir: path.join(empty, "packs"), packs: [], problems: [] });
		} finally {
			await fs.rm(empty, { recursive: true, force: true });
		}
	});

	test("a linked pack folder is not read", async () => {
		await fs.symlink(path.join(workspace, "packs", "shorts"), path.join(workspace, "packs", "linked"), "junction");
		try {
			const { packs, problems } = await listPacks({ AGENT_WORKSPACE: workspace });
			expect(packs.map((pack) => pack.id)).toEqual(["shorts"]);
			expect(problems).toContainEqual({ file: "linked", problem: "linked folders are not read; copy the pack here" });
		} finally {
			await fs.unlink(path.join(workspace, "packs", "linked"));
		}
	});

	test("pack presets are listed after the workspace's own and are never written", async () => {
		expect((await readPackPresets({ AGENT_WORKSPACE: workspace })).map(({ pack, preset }) => [pack, preset.name, preset.style.fontSize]))
			.toEqual([["shorts", "shorts: Bold", 12]]);
		const previous = process.env.AGENT_WORKSPACE;
		process.env.AGENT_WORKSPACE = workspace;
		try {
			await write("presets/readable.json", JSON.stringify({ name: "Readable", style: { fontSize: 9 } }));
			const list = async () => (await (await GET(new Request("http://localhost:3000/api/agent/presets", { headers: { host: "localhost:3000" } }))).json()) as { name: string; style: { fontSize: number } }[];
			expect((await list()).map((preset) => preset.name)).toEqual(["Readable", "shorts: Bold"]);
			const saved = await POST(new Request("http://localhost:3000/api/agent/presets", {
				method: "POST",
				headers: { "Content-Type": "application/json", host: "localhost:3000" },
				body: JSON.stringify({ name: "shorts: Bold", style: { fontSize: 20 } }),
			}));
			expect(saved.status).toBe(200);
			expect((await list()).map((preset) => [preset.name, preset.style.fontSize])).toEqual([["Readable", 9], ["shorts: Bold", 20]]);
			expect(JSON.parse(await fs.readFile(path.join(workspace, "packs", "shorts", "presets", "bold.json"), "utf8")).style.fontSize).toBe(12);
		} finally {
			if (previous === undefined) delete process.env.AGENT_WORKSPACE;
			else process.env.AGENT_WORKSPACE = previous;
		}
	});

	test("a pack's linked sound, music, skills or presets folder is not read", async () => {
		// Files somewhere else on the computer (here a folder of this workspace, so the test cleans it up).
		await write("elsewhere/private-call.wav", "wav");
		await write("elsewhere/hook/SKILL.md", "---\nname: private-hook\n---\nNot this pack's.");
		await write("elsewhere/look.json", JSON.stringify({ name: "Private look", style: { fontSize: 30 } }));
		await write("packs/shared/pack.json", JSON.stringify({ name: "Shared" }));
		const links = ["sfx", "music", "skills", "presets"].map((name) => path.join(workspace, "packs", "shared", name));
		for (const link of links) await fs.symlink(path.join(workspace, "elsewhere"), link, "junction");
		await write("packs/shared/pack-link.json", JSON.stringify({ name: "Linked manifest" }));
		await fs.mkdir(path.join(workspace, "packs", "manifest-link"));
		const manifestLink = await fs.symlink(path.join(workspace, "packs", "shared", "pack-link.json"), path.join(workspace, "packs", "manifest-link", "pack.json"))
			.then(() => true, () => false);
		try {
			const filesRoot = path.join(workspace, "files");
			const env = { AGENT_WORKSPACE: workspace };
			expect(libraryRoots(filesRoot, env)).toEqual([path.join(filesRoot, "sfx"), path.join(workspace, "packs", "shorts", "sfx")]);
			expect(libraryRoots(filesRoot, env, MUSIC_LIBRARY)).toEqual([path.join(filesRoot, "music"), path.join(workspace, "packs", "shorts", "music")]);
			const found = await handleSfx({ kind: "search", query: "private call", sources: ["library"] }, { filesRoot, env });
			expect((found.body as { results: unknown[] }).results).toEqual([]);
			const shared = (await listPacks(env)).packs.find((pack) => pack.id === "shared");
			expect(shared?.skills).toEqual([]);
			expect((await readPackPresets(env)).filter(({ pack }) => pack === "shared")).toEqual([]);
			// A linked pack.json is not read either (where links can be made).
			if (manifestLink) expect((await listPacks(env)).packs.map((pack) => pack.id)).not.toContain("manifest-link");
		} finally {
			for (const link of links) await fs.unlink(link);
		}
	});

	test("pack sounds join the sound and music libraries", async () => {
		const filesRoot = path.join(workspace, "files");
		const env = { AGENT_WORKSPACE: workspace };
		expect(libraryRoots(filesRoot, env)).toEqual([path.join(filesRoot, "sfx"), path.join(workspace, "packs", "shorts", "sfx")]);
		expect(libraryRoots(filesRoot, env, MUSIC_LIBRARY)).toEqual([path.join(filesRoot, "music"), path.join(workspace, "packs", "shorts", "music")]);
		const found = await handleSfx({ kind: "search", query: "whoosh", sources: ["library"] }, { filesRoot, env });
		expect((found.body as { results: { name: string }[] }).results.map((result) => result.name)).toEqual(["whoosh fast"]);
	});
});

describe("pack files", () => {
	test("manifest checks", () => {
		expect(validateManifest({ name: " Basics ", homepage: "https://example.com/pack" })).toEqual({ name: "Basics", retired: [], homepage: "https://example.com/pack" });
		expect(() => validateManifest({ name: "x", homepage: "http://example.com" })).toThrow("https link");
		expect(() => validateManifest({ name: "x", retired: "old" })).toThrow("list of skill names");
		expect(() => validateManifest({ name: "x".repeat(81) })).toThrow("at most 80");
		expect(() => validateManifest([])).toThrow("object");
	});

	test("front matter", () => {
		expect(frontMatter("---\nname: 'quoted'\nsteps: |\n  one\n  two\n---\nBody").fields).toEqual({ name: "quoted", steps: "one\ntwo" });
		expect(frontMatter("No front matter").fields).toEqual({});
		expect(frontMatter("---\nname: x\n---\r\nBody").body).toBe("Body");
	});
});
