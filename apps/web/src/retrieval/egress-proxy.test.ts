import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { proxyEnv, startPublicProxy } from "./egress-proxy";
import { runYtDlpProcess } from "./process";

let server: http.Server;
let port = 0;
beforeAll(async () => {
	server = http.createServer((request, response) => response.end("local secret " + request.url));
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
		const proxy = await startPublicProxy({});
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
		const proxy = await startPublicProxy({ BOPENCUT_ALLOW_PRIVATE_URLS: "1" });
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
		const proxy = await startPublicProxy({ BOPENCUT_ALLOW_PRIVATE_URLS: "1" });
		const { status, socket } = await tunnel({ proxy: proxy.url, target: `127.0.0.1:${port}` });
		expect(status).toBe(200);
		const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
		proxy.close();
		await closed;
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
});
