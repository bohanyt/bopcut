// HTTP side of live sync (see op-log-server.ts), for the editor on the same machine:
// GET  /api/sync/<projectId>/head             {seq, enabled}: the number of the project's last event, and
//                                             whether tabs sync (BOPENCUT_LIVE_SYNC=1); seq is 0 when not
// GET  /api/sync/<projectId>/events?after=N   server-sent events: the events after N, then each new one
//      [&tab=T]                               (`event: reload` when the log no longer reaches back to N);
//                                             with `tab`, other features can send the tab events on it
// POST /api/sync/<projectId>/ops              {tab, ops, actor?: "agent", force?} -> {seq, refused}
import { isForeignOrigin } from "@/agent/origin";
import { readTextLimited } from "@/agent/request-body";
import { decodeSyncJson, encodeSyncJson, type TimelineOp } from "./ops";
import { eventsAfter, listen, liveSyncEnabled, postOps, syncHead, syncProjectExists, type SyncEvent } from "./op-log-server";
import { onProjectActivity } from "@/agent/mcp-presence";
import { addWakeTab, streamEvent, tellIfDeleted } from "@/agent/wake-server";

const PROJECT_ID = /^[\w-]{1,128}$/;
const TAB = /^[\w-]{1,64}$/;
/** A batch is the ops of a few edits; anything larger is a whole-project change and is saved whole. */
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const HEARTBEAT_MS = 20_000;

const json = (body: unknown, status = 200) =>
	new Response(encodeSyncJson(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** `workspace`: the agent workspace, so this stream also wakes its tab for agent work (see wake-server.ts). */
export async function handleSync(req: Request, slug: string[], workspace?: string): Promise<Response> {
	const [projectId, action] = slug;
	if (!projectId || !PROJECT_ID.test(projectId) || slug.length !== 2) return json({ error: "Not found" }, 404);
	if (req.method === "GET" && action === "head") {
		// With live sync off, tabs do not sync: the project is only checked to exist, not read and kept in memory.
		if (!liveSyncEnabled()) return (await syncProjectExists(projectId)) ? json({ seq: 0, enabled: false }) : json({ error: "No such project" }, 404);
		const seq = await syncHead(projectId);
		return seq === null ? json({ error: "No such project" }, 404) : json({ seq, enabled: true });
	}
	if (req.method === "GET" && action === "events") return events(req, projectId, workspace);
	if (req.method === "POST" && action === "ops") {
		if (isForeignOrigin(req)) return json({ error: "Requests must come from the editor itself" }, 403);
		// Tabs only send ops while live sync is on; with it off nothing may change the stored project this way.
		if (!liveSyncEnabled()) return json({ error: "Live sync is off on this server (BOPENCUT_LIVE_SYNC=1)" }, 409);
		const text = await readTextLimited(req, MAX_BODY_BYTES).catch(() => "");
		if (text === null) return json({ error: "Too many changes at once" }, 413);
		let body: { tab?: unknown; ops?: unknown };
		try {
			body = decodeSyncJson(text);
		} catch {
			return json({ error: "Invalid ops" }, 400);
		}
		if (typeof body?.tab !== "string" || !TAB.test(body.tab) || !Array.isArray(body.ops) || body.ops.some((op) => typeof (op as { op?: unknown })?.op !== "string")) {
			return json({ error: "Invalid ops" }, 400);
		}
		const actor = (body as { actor?: unknown }).actor === "agent" ? "agent" : "person";
		const result = await postOps(projectId, { tab: body.tab, ops: body.ops as TimelineOp[], actor, force: (body as { force?: unknown }).force === true });
		return result ? json(result) : json({ error: "No such project" }, 404);
	}
	return json({ error: "Not found" }, 404);
}

function events(req: Request, projectId: string, workspace?: string): Response {
	const params = new URL(req.url).searchParams;
	const after = Number(params.get("after") ?? "0");
	const tab = params.get("tab");
	const tabId = tab !== null && TAB.test(tab) ? tab : undefined;
	const encoder = new TextEncoder();
	let stop = () => {};
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			let closed = false;
			const send = (text: string) => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(text));
				} catch {
					closed = true;
				}
			};
			const sendEvent = (event: SyncEvent) => send(`id: ${event.seq}\ndata: ${encodeSyncJson(event)}\n\n`);
			// New events wait until the backlog is out, so none is lost or sent twice.
			let last = Number.isFinite(after) && after >= 0 ? after : 0;
			let backlogSent = false;
			const waiting: SyncEvent[] = [];
			const unlisten = listen(projectId, (event) => {
				if (!backlogSent) return void waiting.push(event);
				if (event.seq > last) {
					last = event.seq;
					sendEvent(event);
				}
			});
			// A first line at once: the tab knows the stream is open (its wake-ups ride on it) before any event.
			send(": open\n\n");
			const heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
			// An AI app working on this project: the editor's indicator shows it at once.
			// The tab's wake-ups for agent work come on this stream too: one long-lived connection per tab.
			// Other features' events for the tab (scrub proxies) come on it as well: see `tabChannel`.
			const offWake = workspace
				? addWakeTab(workspace, {
					projectId,
					id: tabId,
					wake: (kind) => send(streamEvent("wake", { kind })),
					tabs: (count) => send(streamEvent("tabs", { count })),
					send: (event, data) => send(streamEvent(event, data)),
				})
				: () => {};
			if (workspace) tellIfDeleted(projectId, send);
			const offPresence = onProjectActivity((id, activity) => {
				if (id === projectId) send(`event: presence\ndata: ${JSON.stringify(activity)}\n\n`);
			});
			stop = () => {
				if (closed) return;
				closed = true;
				clearInterval(heartbeat);
				offPresence();
				offWake();
				unlisten();
				try { controller.close(); } catch { /* already closed */ }
			};
			req.signal.addEventListener("abort", stop, { once: true });
			const backlog = await eventsAfter(projectId, last);
			if (backlog === null) {
				send("event: reload\ndata: {}\n\n");
			} else {
				for (const event of backlog) {
					last = event.seq;
					sendEvent(event);
				}
			}
			backlogSent = true;
			for (const event of waiting) {
				if (event.seq > last) {
					last = event.seq;
					sendEvent(event);
				}
			}
		},
		cancel() {
			stop();
		},
	});
	return new Response(stream, {
		headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" },
	});
}
