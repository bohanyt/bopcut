import { expect, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { endLauncher } from "./end-launcher";

const launcher = fileURLToPath(new URL("../../../script/start-local.mjs", import.meta.url));
// The dotenv loader that Next's server runs when it starts, copied into each test build.
const nextEnv = path.dirname(createRequire(createRequire(import.meta.url).resolve("next/package.json")).resolve("@next/env/package.json"));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();

/** An editor of one file, built by `bun run build` as the launcher runs it. */
const BUILD = `import { cp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
const out = ".next/standalone/apps/web";
await mkdir(out, { recursive: true });
await writeFile(out + "/.env.production", "SECRET=1");
const version = (await readFile("VERSION", "utf8")).trim();
const modules = ".next/standalone/node_modules";
await mkdir(modules + "/next", { recursive: true });
await writeFile(modules + "/next/package.json", JSON.stringify({ name: "next" }));
await cp(process.env.TEST_NEXT_ENV, modules + "/@next/env", { recursive: true });
// Next's name for a package that stays outside its bundles: a link. A relative one needs special rights on Windows.
await mkdir(out + "/.next/node_modules", { recursive: true });
await symlink(process.platform === "win32" ? resolve(modules + "/next") : "../../../../node_modules/next", out + "/.next/node_modules/next-1a2b", "junction");
await writeFile(out + "/server.js", version === "broken" ? "process.exit(1);" : \`const server = require("node:http").createServer((req, res) => {
 res.end(\${JSON.stringify(version)});
 if (req.url !== "/stop") return;
 res.on("close", () => process.exit(0));
 setTimeout(() => process.exit(0), 500);
});
server.listen(Number(process.env.PORT), process.env.HOSTNAME);\`);`;

test("a published build is downloaded instead of built, and an update waits until it is there", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "bopcut-ready-"));
	const [origin, maker, clone, published] = ["origin", "maker", "clone", "published"].map((name) => path.join(root, name));
	const web = path.join(origin, "apps", "web");
	await fs.mkdir(web, { recursive: true });
	await fs.mkdir(path.join(origin, "script"));
	await fs.copyFile(launcher, path.join(origin, "script", "start-local.mjs"));
	await fs.writeFile(path.join(origin, ".gitignore"), ".next/\nnode_modules/\nworkspace/\n.env*\n!.env.example\n.bopencut-updates.jsonl\n");
	await fs.writeFile(path.join(origin, "package.json"), JSON.stringify({ name: "test-root", workspaces: ["apps/*"] }));
	await fs.writeFile(path.join(web, "package.json"), JSON.stringify({ name: "test-editor", scripts: { build: "bun build.mjs" } }));
	await fs.writeFile(path.join(web, "build.mjs"), BUILD);
	await fs.writeFile(path.join(web, ".env.example"), "NEXT_PUBLIC_SITE_URL=http://localhost:3000\n");
	execFileSync(process.execPath, ["--no-env-file", "install"], { cwd: origin, windowsHide: true, stdio: "pipe" });
	git(origin, "init", "-b", "main");
	git(origin, "config", "user.name", "Test");
	git(origin, "config", "user.email", "test@example.test");
	const commit = async (version: string) => {
		await fs.writeFile(path.join(web, "VERSION"), version);
		git(origin, "add", ".");
		git(origin, "commit", "-m", version);
		return git(origin, "rev-parse", "HEAD");
	};
	const asked: string[] = [];
	const site = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
		const name = new URL(request.url).pathname.slice(1);
		asked.push(name);
		const file = Bun.file(path.join(published, name));
		return await file.exists() ? new Response(file) : new Response("Not Found", { status: 404 });
	} });
	const env: NodeJS.ProcessEnv = { ...process.env, BOPCUT_BUILDS_URL: site.url.href, BOPENCUT_AUTO_UPDATE: "1", BOPCUT_LANG: "en", TEST_NEXT_ENV: nextEnv };
	for (const name of ["BOPCUT_PREBUILT", "BOPENCUT_DATA", "AGENT_WORKSPACE", "AGENT_FILES_ROOT"]) delete env[name];
	const run = (cwd: string, ...flags: string[]) => {
		const child = spawn(process.execPath, ["--no-env-file", "script/start-local.mjs", ...flags], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
		const output = { log: "" };
		for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output.log += chunk; });
		return { child, output, done: new Promise<number | null>((resolve) => child.once("close", resolve)) };
	};
	/** Publishes the commit checked out in origin, as CI does. */
	const publish = async () => {
		await fs.rm(maker, { recursive: true, force: true });
		git(root, "clone", origin, maker);
		const { done, output } = run(maker, `--pack=${published}`);
		if (await done !== 0) throw new Error(output.log);
		await fs.writeFile(path.join(published, "newest.txt"), `${git(maker, "rev-parse", "HEAD")}\n`);
	};
	const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
	const { port } = probe;
	await probe.stop(true);
	let flags = ["--update-now"];
	/** Starts the clone until it serves, and answers what it serves and said. `open`: while it is open. */
	const start = async (open?: () => Promise<void>) => {
		const { child, output, done } = run(clone, `--port=${port}`, ...flags);
		for (let attempt = 0; attempt < 1000 && child.exitCode === null && !output.log.includes("Open http"); attempt++) await Bun.sleep(20);
		if (!output.log.includes("Open http")) {
			child.kill();
			await done;
			throw new Error(output.log);
		}
		const version = await (await fetch(`http://127.0.0.1:${port}/`)).text();
		await open?.();
		await endLauncher({ url: `http://127.0.0.1:${port}`, launcher: child, ended: done, log: () => output.log });
		return { version, log: output.log };
	};
	const builds = path.join(clone, ".git", "bopencut-local", "builds");
	try {
		const first = await commit("first");
		await publish();
		git(root, "clone", origin, clone);
		git(clone, "config", "bopcut.prebuilt", "true");
		// As the installer leaves it: the defaults are no reason to build, nor is a name that .env.example no longer has.
		await fs.writeFile(path.join(clone, "apps", "web", ".env.local"), 'NEXT_PUBLIC_SITE_URL="http://localhost:3000"\nNEXT_PUBLIC_OLD_API_URL=https://old.example\nFREESOUND_API_KEY=x\n');
		expect(await start()).toMatchObject({ version: "first" });
		// Nothing was installed or built, no archive stays, and the packed build had no env file.
		expect(await fs.readdir(path.join(clone, ".git", "bopencut-local"))).not.toContain("source");
		expect(await fs.readdir(builds)).toEqual([first]);
		expect((await fs.readdir(path.join(builds, first, "apps", "web"))).sort()).toEqual([".env.local", ".next", "server.js"]);
		// Without rights that most people on Windows lack, no link can be unpacked: the build holds a copy.
		const alias = path.join(builds, first, "apps", "web", ".next", "node_modules", "next-1a2b");
		expect((await fs.lstat(alias)).isDirectory()).toBe(true);
		expect(await fs.readdir(alias)).toEqual(["package.json"]);

		const second = await commit("second");
		const early = await start();
		expect(early).toMatchObject({ version: "first", log: expect.stringContaining("Update skipped: the new version is not ready to download yet") });
		await publish();
		const [archive] = (await fs.readdir(published)).filter((name) => name.includes(second) && name.endsWith(".tar.gz"));
		const whole = await fs.readFile(path.join(published, archive));
		await fs.writeFile(path.join(published, archive), whole.subarray(0, whole.length - 20));
		expect(await start()).toMatchObject({ version: "first", log: expect.stringContaining("the download arrived damaged") });
		expect(await fs.readdir(builds)).toEqual([first]);
		await fs.writeFile(path.join(published, archive), whole);
		expect(await start()).toMatchObject({ version: "second" });
		expect((await fs.readdir(builds)).sort()).toEqual([first, second].sort());

		// Two versions came and the last one is still being built: the one before it is taken.
		const third = await commit("third");
		await publish();
		await commit("fourth");
		expect(await start()).toMatchObject({ version: "third" });
		expect(git(clone, "rev-parse", "HEAD")).toBe(third);

		// Without --update-now nobody waits for a download: it comes while the editor is open, for the next start.
		flags = [];
		env.BOPCUT_PREPARE_AFTER_MS = "0";
		const next = path.join(clone, ".git", "bopencut-local", "next-build");
		const prepared = (commit: string) => async () => {
			for (let attempt = 0; attempt < 1000 && await fs.readFile(next, "utf8").catch(() => "") !== commit; attempt++) await Bun.sleep(20);
			expect(await fs.readFile(next, "utf8")).toBe(commit);
		};
		await publish();
		const fourth = git(origin, "rev-parse", "HEAD");
		expect(await start(prepared(fourth))).toMatchObject({ version: "third" });
		expect(git(clone, "rev-parse", "HEAD")).toBe(third);
		expect(await start()).toMatchObject({ version: "fourth", log: expect.stringContaining("Updated bopcut") });
		expect(git(clone, "rev-parse", "HEAD")).toBe(fourth);

		// A version whose editor does not start is tried once.
		const broken = await commit("broken");
		await publish();
		await start(prepared(broken));
		expect(await start()).toMatchObject({ version: "fourth", log: expect.stringContaining("Update skipped: The editor did not start") });
		const after = await start();
		expect(after.version).toBe("fourth");
		expect(after.log).not.toContain("Update skipped");

		// A build that was damaged on the disk is downloaded again.
		await fs.writeFile(path.join(builds, fourth, "apps", "web", "server.js"), "process.exit(1);");
		expect(await start()).toMatchObject({ version: "fourth", log: expect.stringContaining("Downloading it again") });
		expect(await start()).toMatchObject({ version: "fourth", log: expect.not.stringContaining("Downloading it again") });

		// So is one whose files went missing: what is left of it is no reason to build here.
		await fs.rm(path.join(builds, fourth, "apps", "web", "server.js"));
		expect(await start()).toMatchObject({ version: "fourth", log: expect.not.stringContaining("Building it here") });
		expect(await fs.readdir(path.join(clone, ".git", "bopencut-local"))).not.toContain("source");

		// An update whose checkout was stopped halfway, with git's lock left behind, is completed by the next start.
		await fs.writeFile(path.join(clone, ".git", "bopencut-local", "moving-checkout"), `${fourth} ${fourth}`);
		await fs.writeFile(path.join(clone, "apps", "web", "VERSION"), "half");
		await fs.writeFile(path.join(clone, ".git", "index.lock"), "");
		expect(await start()).toMatchObject({ version: "fourth" });
		expect(git(clone, "status", "--porcelain")).toBe("");
		expect(await fs.readdir(path.join(clone, ".git", "bopencut-local"))).not.toContain("moving-checkout");
		// Without that note the changes are the person's: they stay.
		await fs.writeFile(path.join(clone, "apps", "web", "VERSION"), "mine");
		expect(await start()).toMatchObject({ version: "fourth" });
		expect(await fs.readFile(path.join(clone, "apps", "web", "VERSION"), "utf8")).toBe("mine");
		git(clone, "checkout", "--", ".");

		// --previous goes back to the version before, and stays there until there is one newer than the bad one.
		flags = ["--previous"];
		expect(await start()).toMatchObject({ version: "third", log: expect.stringContaining("Back to the version before") });
		expect(git(clone, "rev-parse", "HEAD")).toBe(third);
		expect(git(clone, "status", "--porcelain")).toBe("");
		await expect(start()).rejects.toThrow("There is no earlier version to go back to");
		flags = [];
		const good = await commit("good");
		await publish();
		await start(prepared(good));
		expect(await start()).toMatchObject({ version: "good" });
		flags = ["--update-now"];

		// A value that is built in makes this checkout's build its own.
		await fs.writeFile(path.join(clone, "apps", "web", ".env.local"), "NEXT_PUBLIC_SITE_URL=https://cut.example\n");
		await commit("fifth");
		asked.length = 0;
		expect(await start()).toMatchObject({ version: "fifth", log: expect.stringContaining("NEXT_PUBLIC_SITE_URL in your .env file is built into the editor") });
		expect(asked).toEqual([]);

		// Back to downloads: the checkout and packages of that build are cleared while the editor is open. A link in
		// them goes, not the folder it leads to; what a stopped start left goes too.
		const state = path.join(clone, ".git", "bopencut-local");
		const elsewhere = path.join(root, "elsewhere");
		await fs.mkdir(elsewhere);
		await fs.writeFile(path.join(elsewhere, "keep.txt"), "mine");
		const link = async (from: string) => {
			await fs.mkdir(path.dirname(from), { recursive: true });
			await fs.symlink(elsewhere, from, "junction");
		};
		await link(path.join(state, "source", "node_modules", "linked"));
		await link(path.join(state, "source-old", "node_modules", "linked"));
		await fs.writeFile(path.join(state, "source", "read-only.txt"), "", { mode: 0o444 });
		await publish();
		await fs.rm(path.join(clone, "apps", "web", ".env.local"));
		const sources = async () => (await fs.readdir(state)).filter((name) => name.startsWith("source"));
		// Not before the editor has had its time to open.
		expect(await start()).toMatchObject({ version: "fifth" });
		expect((await sources()).sort()).toEqual(["source", "source-old"]);
		env.BOPCUT_CLEAR_AFTER_MS = "0";
		expect(await start(async () => {
			for (let attempt = 0; attempt < 500 && (await sources()).length; attempt++) await Bun.sleep(20);
		})).toMatchObject({ version: "fifth" });
		expect(await sources()).toEqual([]);
		expect(await fs.readFile(path.join(elsewhere, "keep.txt"), "utf8")).toBe("mine");

		// A build made here after that works, in a checkout of its own, which stays.
		await fs.writeFile(path.join(clone, "apps", "web", ".env.local"), "NEXT_PUBLIC_SITE_URL=https://cut.example\n");
		await commit("sixth");
		expect(await start(() => Bun.sleep(300))).toMatchObject({ version: "sixth" });
		expect(await sources()).toEqual(["source"]);
	} finally {
		await site.stop(true);
		await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	}
}, 120_000);
