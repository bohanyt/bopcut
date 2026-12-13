import { isForeignOrigin } from "@/agent/origin";
import { readJsonLimited, TOO_LARGE } from "@/agent/request-body";
import { STREAM_TAB, tabChannel } from "@/agent/wake-server";
import { clearProxies, openSession, pauseProxyJobs, proxyPath, updateSession } from "@/services/proxies/server";
import { safeId, streamMediaFile } from "@/services/storage/server/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function allowed(request: Request) {
	const host = request.headers.get("host") ?? new URL(request.url).host;
	return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) &&
		request.headers.get("sec-fetch-site") !== "cross-site" && !isForeignOrigin(request);
}

/**
 * Sessions whose updates ride on their tab's stream (wake or live sync), by session id: how each ends.
 * A browser keeps six connections per server for all its tabs, so a tab holds one long-lived stream.
 */
const attached = new Map<string, () => void>();

function ids(value: unknown): string[] {
	if (!Array.isArray(value) || value.length > 2000) throw new Error("Invalid asset list");
	return [...new Set(value.map((id: unknown) => typeof id === "string" ? safeId(id) : ""))].filter(Boolean);
}
export async function GET(request: Request) {
	if (!allowed(request)) return new Response(null, { status: 403 });
	const file = await proxyPath(new URL(request.url).searchParams.get("key") ?? "");
	return file ? streamMediaFile(file, file.endsWith(".webm") ? "video/webm" : "video/mp4", request.headers.get("range"), request.signal) : new Response(null, { status: 404 });
}
export async function POST(request: Request) {
	if (!allowed(request)) return new Response(null, { status: 403 });
	try {
		const read = await readJsonLimited(request, 1024 * 1024);
		if (read === TOO_LARGE) return new Response(null, { status: 413 });
		if (!read || typeof read !== "object") return new Response(null, { status: 400 });
		// Each field is checked where it is used, as before.
		const body = read as Record<string, any>;
		const id = safeId(body.id ?? "");
		if (body.action === "update") {
			if (!Number.isSafeInteger(body.sequence) || body.sequence < 1) return new Response(null, { status: 400 });
			updateSession(id, { ...(body.ids === undefined ? {} : { ids: ids(body.ids) }), ...(typeof body.paused === "boolean" ? { paused: body.paused } : {}) },
				body.sequence, body.replaced === undefined ? [] : ids(body.replaced));
			return new Response(null, { status: 204 });
		}
		if (body.action === "close") {
			attached.get(id)?.();
			return new Response(null, { status: 204 });
		}
		if (body.enabled === false && body.action !== "pause") return new Response(null, { status: 204 });
		const project = body.action === "pause" ? "" : safeId(body.project ?? "");
		const queue = body.action === "pause" ? [] : ids(body.ids);
		const options = {
			project, ids: queue, paused: !!body.paused, software: body.software === true,
			build: body.enabled === true || process.env.BOPENCUT_PROXIES !== "manual",
			retry: typeof body.retry === "number" ? body.retry : undefined,
		};
		// The editor tab's own stream carries the updates; the session ends with that stream.
		if (body.action !== "pause" && body.tab !== undefined) {
			if (typeof body.tab !== "string" || !STREAM_TAB.test(body.tab)) return new Response(null, { status: 400 });
			const channel = tabChannel(body.tab, project);
			if (!channel) return new Response(null, { status: 409 });
			attached.get(id)?.();
			const close = openSession(id, { ...options, send(update) { channel.send("proxies", { id, update }); } });
			let ended = false;
			let off = () => {};
			const end = () => {
				if (ended) return;
				ended = true;
				off();
				close();
				if (attached.get(id) === end) attached.delete(id);
			};
			attached.set(id, end);
			off = channel.onClose(end);
			return new Response(null, { status: 204 });
		}
		let close: (() => void) | undefined;
		let closed = false;
		const encoder = new TextEncoder();
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode("\n"));
				close = body.action === "pause" ? pauseProxyJobs() : openSession(id, {
					...options,
					send(update) { if (!closed && !request.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(update) + "\n")); },
				});
				request.signal.addEventListener("abort", () => {
					if (closed) return;
					closed = true;
					close?.();
					controller.close();
				}, { once: true });
			},
			cancel() { closed = true; close?.(); },
		});
		return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
	} catch { return new Response(null, { status: 400 }); }
}
export async function DELETE(request: Request) {
	if (!allowed(request)) return new Response(null, { status: 403 });
	if (!await clearProxies()) return new Response(null, { status: 409 });
	return new Response(null, { status: 204 });
}
