import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { proxyEnv, startPublicProxy } from "./egress-proxy";
import { Cancelled } from "./jobs";
import { runYtDlpProcess, ytDlpLimits } from "./process";

let server: http.Server;
let port = 0;
beforeAll(async () => {
	server = http.createServer((request, response) => {
		if (request.url === "/large") response.end(Buffer.alloc(4 * 1024 * 1024, "a"));
		else response.end("local secret " + request.url);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Expected a TCP server");
	port = address.port;
});
afterAll(() => server.close());

/** A CONNECT request through `proxy`: the answer's status, and the socket when a tunnel opened. */
function tunnel({ proxy, target }: { proxy: string; target: string }): Promise<{ status: number; socket: net.Socket }> {
	return new Promise((resolve, reject) => {
		const socket = net.connect({ host: "127.0.0.1", port: Number(new URL(proxy).port) });
		let head = "";
		const onData = (chunk: Buffer) => {
			head += chunk.toString("latin1");
			if (!head.includes("\r\n\r\n")) return;
			socket.off("data", onData);
			resolve({ status: Number(/^HTTP\/1\.1 (\d{3})/.exec(head)?.[1]), socket });
		};
		socket.on("data", onData);
		socket.once("error", reject);
		socket.once("connect", () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
	});
}

/** A plain-HTTP request for an absolute URL, sent to the proxy as a client configured with it would. */
function forward({ proxy, url }: { proxy: string; url: string }): Promise<{ status: number; body: string }> {
	return new Promise((resolve, reject) => {
		const request = http.request({ host: "127.0.0.1", port: Number(new URL(proxy).port), path: url, headers: { Host: new URL(url).host } }, (response) => {
			let body = "";
			response.on("data", (chunk: Buffer) => { body += chunk.toString(); });
			response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
		});
		request.once("error", reject);
		request.end();
	});
}

function readAll(socket: net.Socket): Promise<string> {
	return new Promise((resolve) => {
		let text = "";
		socket.on("data", (chunk: Buffer) => { text += chunk.toString(); });
		socket.once("close", () => resolve(text));
	});
}

describe("public-only proxy", () => {
	test("refuses tunnels and requests to this machine, however the address is written", async () => {
		const proxy = await startPublicProxy({ env: {} });
		try {
			for (const target of [`localhost:${port}`, `127.0.0.1:${port}`, `[::ffff:127.0.0.1]:${port}`, `[::1]:${port}`]) {
				const { status, socket } = await tunnel({ proxy: proxy.url, target });
				socket.destroy();
				expect([target, status]).toEqual([target, 403]);
			}
			for (const url of [`http://localhost:${port}/a`, `http://127.0.0.1:${port}/b`, `http://[::ffff:7f00:1]:${port}/c`]) {
				expect([url, (await forward({ proxy: proxy.url, url })).status]).toEqual([url, 403]);
			}
			expect(proxy.refused).toEqual(["localhost", "127.0.0.1", "::ffff:127.0.0.1", "::1", "::ffff:7f00:1"]);
			// A malformed target is not tried at all.
			const odd = await tunnel({ proxy: proxy.url, target: "no-port" });
			odd.socket.destroy();
			expect(odd.status).toBe(400);
		} finally {
			proxy.close();
		}
	});

	test("relays tunnels and plain requests where they are allowed", async () => {
		const proxy = await startPublicProxy({ env: { BOPENCUT_ALLOW_PRIVATE_URLS: "1" } });
		try {
			const { status, socket } = await tunnel({ proxy: proxy.url, target: `localhost:${port}` });
			expect(status).toBe(200);
			const answer = readAll(socket);
			socket.write("GET /tunnelled HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
			expect(await answer).toContain("local secret /tunnelled");
			expect(await forward({ proxy: proxy.url, url: `http://localhost:${port}/plain` })).toEqual({ status: 200, body: "local secret /plain" });
			expect(proxy.refused).toEqual([]);
		} finally {
			proxy.close();
		}
	});

	test("closing it ends open tunnels", async () => {
		const proxy = await startPublicProxy({ env: { BOPENCUT_ALLOW_PRIVATE_URLS: "1" } });
		const { status, socket } = await tunnel({ proxy: proxy.url, target: `127.0.0.1:${port}` });
		expect(status).toBe(200);
		const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
		proxy.close();
		await closed;
	});

	test("past its budget it closes every connection and opens no new one", async () => {
		let calls = 0;
		const proxy = await startPublicProxy({ env: { BOPENCUT_ALLOW_PRIVATE_URLS: "1" }, maxBytes: 256 * 1024, onOverBudget: () => { calls += 1; } });
		try {
			const { status, socket } = await tunnel({ proxy: proxy.url, target: `127.0.0.1:${port}` });
			expect(status).toBe(200);
			const answer = readAll(socket);
			socket.write("GET /large HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
			// Bytes still on their way when the budget ran out are dropped with the connection.
			expect((await answer).length).toBeLessThan(4 * 1024 * 1024);
			expect(proxy.overBudget()).toBe(true);
			expect(calls).toBe(1);
			// A later connection is closed before it can ask for anything.
			const late = net.connect({ host: "127.0.0.1", port: Number(new URL(proxy.url).port) });
			late.on("error", () => {});
			await new Promise<void>((resolve) => late.once("close", () => resolve()));
			expect(calls).toBe(1);
		} finally {
			proxy.close();
		}
	});

	test("a budget it stays under changes nothing", async () => {
		const proxy = await startPublicProxy({ env: { BOPENCUT_ALLOW_PRIVATE_URLS: "1" }, maxBytes: 64 * 1024 * 1024 });
		try {
			const { socket } = await tunnel({ proxy: proxy.url, target: `127.0.0.1:${port}` });
			const answer = readAll(socket);
			socket.write("GET /large HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
			expect(await answer).toContain("a".repeat(1024));
			expect(proxy.overBudget()).toBe(false);
		} finally {
			proxy.close();
		}
	});

	test("the variables point every spelling at the proxy and clear exceptions", () => {
		expect(proxyEnv({ url: "http://127.0.0.1:1", platform: "win32" })).toEqual({ HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", ALL_PROXY: "http://127.0.0.1:1", NO_PROXY: "" });
		const unix = proxyEnv({ url: "http://127.0.0.1:1", platform: "linux" });
		expect(unix.https_proxy).toBe("http://127.0.0.1:1");
		expect(unix.no_proxy).toBe("");
		expect(Object.keys(unix)).toHaveLength(8);
	});
});

describe("yt-dlp runs through the proxy", () => {
	let dir = "";
	let tool = "";
	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "egress-"));
		tool = path.join(dir, "fake-yt-dlp.js");
		// Stands in for yt-dlp: reports how it was started, then asks the proxy for a tunnel to its link.
		await fs.writeFile(tool, `
			const net = require("node:net");
			const args = process.argv.slice(2);
			const proxy = args[args.indexOf("--proxy") + 1];
			const link = args[args.length - 1];
			const socket = net.connect({ host: "127.0.0.1", port: Number(new URL(proxy).port) }, () => socket.write("CONNECT " + link + " HTTP/1.1\\r\\n\\r\\n"));
			socket.once("data", (data) => {
				const status = Number(String(data).slice(9, 12));
				console.log(JSON.stringify({ status, proxyBeforeLink: args.indexOf("--proxy") < args.lastIndexOf("--"),
					env: process.env.HTTPS_PROXY === proxy && process.env.HTTP_PROXY === proxy, noProxy: process.env.NO_PROXY ?? null }));
				socket.destroy();
				process.exit(args[0] === "strict" && status !== 200 ? 1 : 0);
			});
		`);
	});
	afterAll(() => fs.rm(dir, { recursive: true, force: true }));

	test("the tool gets the proxy, and a refused address is named in the failure", async () => {
		const saved = { allow: process.env.BOPENCUT_ALLOW_PRIVATE_URLS, noProxy: process.env.no_proxy };
		delete process.env.BOPENCUT_ALLOW_PRIVATE_URLS;
		process.env.no_proxy = "localhost";
		try {
			const { stdout } = await runYtDlpProcess(process.execPath, [tool, "report", "--", `localhost:${port}`], undefined, dir);
			const report = JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}");
			expect(report).toMatchObject({ status: 403, proxyBeforeLink: true, env: true });
			expect(["", null]).toContain(report.noProxy);
			await expect(runYtDlpProcess(process.execPath, [tool, "strict", "--", `localhost:${port}`], undefined, dir))
				.rejects.toThrow(`yt-dlp was led to localhost: links to this machine or the local network are not fetched`);
		} finally {
			if (saved.allow === undefined) delete process.env.BOPENCUT_ALLOW_PRIVATE_URLS;
			else process.env.BOPENCUT_ALLOW_PRIVATE_URLS = saved.allow;
			if (saved.noProxy === undefined) delete process.env.no_proxy;
			else process.env.no_proxy = saved.noProxy;
		}
	}, 30_000);

	test("the tool is told of the JavaScript runtime the server runs on, unless it is too old to know the option", async () => {
		const runs = path.join(dir, "runs.txt");
		const write = async (name: string, knows: boolean) => {
			const file = path.join(dir, name);
			await fs.writeFile(file, `
				const args = process.argv.slice(2);
				require("node:fs").appendFileSync(${JSON.stringify(runs)}, JSON.stringify(args) + "\\n");
				if (${!knows} && args.includes("--js-runtimes")) { console.error("yt-dlp: error: no such option: --js-runtimes"); process.exit(2); }
				console.log("done");
			`);
			return file;
		};
		const called = async () => (await fs.readFile(runs, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as string[]);
		// An old one is asked once with the option, then never again.
		const old = await write("old-yt-dlp.js", false);
		const recent = await write("recent-yt-dlp.js", true);
		// Each stands for a command of its own.
		const [first, second] = [path.join(dir, `first${path.extname(process.execPath)}`), path.join(dir, `second${path.extname(process.execPath)}`)];
		await Promise.all([first, second].map((copy) => fs.link(process.execPath, copy).catch(() => fs.copyFile(process.execPath, copy))));
		for (let run = 0; run < 2; run++) {
			expect((await runYtDlpProcess(first, [old, "--", "https://example.com/"], undefined, dir)).stdout.trim()).toBe("done");
		}
		expect((await called()).map((args) => args.includes("--js-runtimes"))).toEqual([true, false, false]);
		await fs.rm(runs);
		expect((await runYtDlpProcess(second, [recent, "--", "https://example.com/"], undefined, dir)).stdout.trim()).toBe("done");
		const [args] = await called();
		const at = args.indexOf("--js-runtimes");
		expect(args[at + 1]).toMatch(/^(bun|node):./);
		expect(args[at + 1].slice(args[at + 1].indexOf(":") + 1)).toBe(process.execPath);
		expect(at).toBeLessThan(args.lastIndexOf("--"));
	}, 30_000);

	describe("limits", () => {
		let sleeper = "";
		beforeAll(async () => {
			// Stands in for a download that never ends.
			sleeper = path.join(dir, "fake-stalled-yt-dlp.js");
			await fs.writeFile(sleeper, "setInterval(() => {}, 1000);");
		});

		test("the settings are read with defaults", () => {
			expect(ytDlpLimits({})).toEqual({ maxMb: 4096, maxMinutes: 60 });
			expect(ytDlpLimits({ BOPENCUT_RETRIEVE_MAX_MB: "512", BOPENCUT_RETRIEVE_MAX_MINUTES: "2.5" })).toEqual({ maxMb: 512, maxMinutes: 2.5 });
			expect(ytDlpLimits({ BOPENCUT_RETRIEVE_MAX_MB: "0", BOPENCUT_RETRIEVE_MAX_MINUTES: "soon" })).toEqual({ maxMb: 4096, maxMinutes: 60 });
		});

		test("a run past its time limit is stopped and says why", async () => {
			const saved = process.env.BOPENCUT_RETRIEVE_MAX_MINUTES;
			process.env.BOPENCUT_RETRIEVE_MAX_MINUTES = "0.01";
			const started = Date.now();
			try {
				await expect(runYtDlpProcess(process.execPath, [sleeper, "--", "https://example.com/"], undefined, dir))
					.rejects.toThrow("yt-dlp was stopped after running 0.01 minutes (BOPENCUT_RETRIEVE_MAX_MINUTES)");
				expect(Date.now() - started).toBeLessThan(20_000);
			} finally {
				if (saved === undefined) delete process.env.BOPENCUT_RETRIEVE_MAX_MINUTES;
				else process.env.BOPENCUT_RETRIEVE_MAX_MINUTES = saved;
			}
		}, 30_000);

		test("the caller's own stop is still a cancellation", async () => {
			const controller = new AbortController();
			setTimeout(() => controller.abort(), 300);
			const failure = await runYtDlpProcess(process.execPath, [sleeper, "--", "https://example.com/"], controller.signal, dir)
				.then(() => null, (error: unknown) => error);
			expect(failure).toBeInstanceOf(Cancelled);
		}, 30_000);
	});
});
