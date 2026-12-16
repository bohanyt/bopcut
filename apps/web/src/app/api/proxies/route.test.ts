import { expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { addWakeTab, resetWake } from "@/agent/wake-server";
import * as proxyServer from "@/services/proxies/server";
import { DELETE, GET, POST } from "./route";

test("all proxy methods require loopback Host even with a matching or missing Origin", async () => {
	for (const handler of [GET, POST, DELETE]) {
		for (const origin of [undefined, "http://other.example:3456"]) {
			const headers = new Headers({ Host: "other.example:3456" });
			if (origin) headers.set("Origin", origin);
			expect((await handler(new Request("http://localhost:3456/api/proxies", { headers }))).status).toBe(403);
		}
	}
});

test("cross-site and foreign browser requests are rejected on loopback", async () => {
	for (const handler of [GET, POST, DELETE]) {
		expect((await handler(new Request("http://localhost/api/proxies", {
			headers: { Host: "localhost", "Sec-Fetch-Site": "cross-site" },
		}))).status).toBe(403);
		expect((await handler(new Request("http://localhost/api/proxies", {
			headers: { Host: "127.0.0.1:3456", Origin: "http://localhost" },
		}))).status).toBe(403);
	}
	expect((await GET(new Request("http://localhost/api/proxies", {
		headers: { Host: "127.0.0.1:3456", Origin: "http://127.0.0.1:3456" },
	}))).status).toBe(404);
});

test("a proxy is served as MP4, or as WebM when it keeps a transparent source's alpha (#1639)", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "proxy-route-"));
	const found = spyOn(proxyServer, "proxyPath");
	try {
		for (const [name, type] of [["a.webm", "video/webm"], ["b.mp4", "video/mp4"]]) {
			const file = path.join(dir, name);
			await fs.writeFile(file, "proxy");
			found.mockResolvedValueOnce(file);
			const response = await GET(new Request("http://localhost/api/proxies?key=k", { headers: { Host: "localhost:3000" } }));
			expect(response.status).toBe(200);
			expect(response.headers.get("content-type")).toBe(type);
			expect(await response.text()).toBe("proxy");
		}
	} finally {
		found.mockRestore();
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test("an editor tab's session rides on the stream the tab already holds and ends with it", async () => {
	const closed: string[] = [];
	const open = spyOn(proxyServer, "openSession").mockImplementation((id, session) => {
		session.send({ state: "empty", done: 0, total: 0, bytes: 0 });
		return () => { closed.push(id); };
	});
	const post = (body: object) => POST(new Request("http://localhost/api/proxies", {
		method: "POST", headers: { Host: "localhost:3000", "Content-Type": "application/json" }, body: JSON.stringify(body),
	}));
	const unwatched = path.join(os.tmpdir(), `bopcut-proxies-unwatched-${process.pid}`);
	const sent: { event: string; data: unknown }[] = [];
	try {
		// The tab's stream is not known (yet): refused, nothing opened.
		expect((await post({ id: "s1", tab: "t1", project: "p1", ids: [] })).status).toBe(409);
		expect((await post({ id: "s1", tab: "../x", project: "p1", ids: [] })).status).toBe(400);
		expect(open).not.toHaveBeenCalled();
		const remove = addWakeTab(unwatched, { projectId: "p1", id: "t1", wake() {}, send: (event, data) => { sent.push({ event, data }); } });
		const response = await post({ id: "s1", tab: "t1", project: "p1", ids: [] });
		expect(response.status).toBe(204);
		expect(response.body).toBeNull();
		expect(sent).toEqual([{ event: "proxies", data: { id: "s1", update: { state: "empty", done: 0, total: 0, bytes: 0 } } }]);
		// The same tab id for another project is another stream.
		expect((await post({ id: "s2", tab: "t1", project: "p2", ids: [] })).status).toBe(409);
		// Opened again (the stream reconnected): the earlier session ends first.
		expect((await post({ id: "s1", tab: "t1", project: "p1", ids: [] })).status).toBe(204);
		expect(closed).toEqual(["s1"]);
		// Ended by the tab (other settings, another project), then nothing more when the stream goes.
		expect((await post({ id: "s3", tab: "t1", project: "p1", ids: [] })).status).toBe(204);
		expect((await post({ id: "s3", action: "close" })).status).toBe(204);
		expect(closed).toEqual(["s1", "s3"]);
		// The stream goes away: the sessions still on it end with it.
		remove();
		expect(closed).toEqual(["s1", "s3", "s1"]);
	} finally {
		open.mockRestore();
		resetWake();
	}
});
