import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { allowedHosts, frameHeaders, refusedRequest } from "./origin";
import { proxy } from "@/proxy";

const check = ({ host, fetchSite = null, path = "/api/agent/status", extraHosts }: { host: string | null; fetchSite?: string | null; path?: string; extraHosts?: string[] }) =>
	refusedRequest({ host, fetchSite, path, extraHosts });

describe("requests the server answers", () => {
	test("only those addressed to this machine", () => {
		for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "LOCALHOST", "127.0.0.1", "localhost.:3000"]) expect(check({ host })).toBeNull();
		// A site whose name now points at 127.0.0.1 (DNS rebinding) keeps its own name in Host.
		for (const host of ["rebind.example:3000", "127.0.0.1.nip.io:3000", "192.168.1.5:3000", "localhost.example", "[::2]:3000", "", null]) {
			expect(check({ host })).toContain("localhost");
		}
		// Every path, pages included.
		expect(check({ host: "rebind.example:3000", path: "/editor/p1" })).not.toBeNull();
	});

	test("names added on purpose, with or without a port", () => {
		const extra = allowedHosts(" studio.lan:3000, 192.168.1.5 ,,");
		expect(extra).toEqual(["studio.lan", "192.168.1.5"]);
		expect(check({ host: "studio.lan:3000", extraHosts: extra })).toBeNull();
		expect(check({ host: "192.168.1.5:3000", extraHosts: extra })).toBeNull();
		expect(check({ host: "other.lan:3000", extraHosts: extra })).not.toBeNull();
		expect(allowedHosts(undefined)).toEqual([]);
	});

	test("API calls from another site's page are refused, the editor's own and command-line ones are not", () => {
		expect(check({ host: "127.0.0.1:3000", fetchSite: "cross-site" })).toContain("other sites");
		expect(check({ host: "127.0.0.1:3000", fetchSite: "cross-site", path: "/api" })).not.toBeNull();
		for (const fetchSite of ["same-origin", "same-site", "none", null]) expect(check({ host: "127.0.0.1:3000", fetchSite })).toBeNull();
		// A link from elsewhere may still open the editor itself.
		expect(check({ host: "127.0.0.1:3000", fetchSite: "cross-site", path: "/editor/p1" })).toBeNull();
	});

	test("the proxy answers 403 before any route runs", async () => {
		const rebound = proxy(new NextRequest("http://rebind.example:3000/api/agent/file?p=status.json", { headers: { host: "rebind.example:3000", "sec-fetch-site": "same-origin" } }));
		expect(rebound.status).toBe(403);
		expect(await rebound.text()).toContain("localhost");
		const crossSite = proxy(new NextRequest("http://127.0.0.1:3000/api/sync/p1/ops", { method: "POST", headers: { host: "127.0.0.1:3000", "sec-fetch-site": "cross-site" } }));
		expect(crossSite.status).toBe(403);
		const local = proxy(new NextRequest("http://127.0.0.1:3000/api/agent/status", { headers: { host: "127.0.0.1:3000" } }));
		expect(local.headers.get("x-middleware-next")).toBe("1");
	});

	test("pages may not be framed by other sites; API answers keep their own headers", () => {
		const page = proxy(new NextRequest("http://127.0.0.1:3000/editor/p1", { headers: { host: "127.0.0.1:3000" } }));
		expect(page.headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
		expect(page.headers.get("x-frame-options")).toBe("SAMEORIGIN");
		const api = proxy(new NextRequest("http://127.0.0.1:3000/api/storage/projects", { headers: { host: "127.0.0.1:3000" } }));
		expect(api.headers.get("content-security-policy")).toBeNull();
		expect(api.headers.get("x-frame-options")).toBeNull();
	});

	test("origins added on purpose may frame pages; anything else in the setting is ignored", () => {
		expect(frameHeaders(undefined)).toEqual({ "Content-Security-Policy": "frame-ancestors 'self'", "X-Frame-Options": "SAMEORIGIN" });
		expect(frameHeaders(" https://studio.lan:8443, http://[::1]:5173 ,,")).toEqual({
			"Content-Security-Policy": "frame-ancestors 'self' https://studio.lan:8443 http://[::1]:5173",
		});
		expect(frameHeaders("*; script-src * https://ok.lan/path 'unsafe-inline' javascript:x")).toEqual({
			"Content-Security-Policy": "frame-ancestors 'self'",
			"X-Frame-Options": "SAMEORIGIN",
		});
	});
});
