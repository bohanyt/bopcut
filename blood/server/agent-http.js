// The agents' four calls (agents.js) over HTTP, for an AI program on this computer.
//
//   GET  {prefix}                       where to start: the guide without a topic, and these addresses
//   POST {prefix}                       with "ops" it is `do`: a model that posts there is not sent away
//   GET  {prefix}/guide/split           a guide (also ?topic=split)
//   GET  {prefix}/read?project=         the timeline          (also POST with {"project":…,"scene":…})
//   GET  {prefix}/check?project=        what is wrong
//   POST {prefix}/do                    {"ops":[{"do":"split","clip":"a1","at":3}],"one":false,"project":…}
//   GET  {prefix}/look/3.png            the picture an answer of media.look names, one of the last few
//   POST {prefix}/at                    {"project","scene","at":12.5,"clips":["a1"]}: where the person is, from a page of
//                                       this editor. `read` ends with it
//   GET  {prefix}/now?project=          who works here and what was done last (present.js), for the page
//   POST {prefix}/mcp                   the same four as tools of the Model Context Protocol (mcp.js)
//
// `?agent=name` tells two programs apart: each has its own undo. An answer is JSON, `{ "ok": true,
// "text": … }` or `{ "ok": false, "why": … }` with one line that says what to send instead. The text says all
// that was done; with `?results=1` a program gets it also as `results`, an object for each operation.
//
// The guards are the page's, and one more. Only this computer may ask: the caller's address and the
// name it called the server by are both this computer's, so a page of another site can't reach it
// by a name that points here. And a request a browser sends for another site is refused.

import { randomUUID } from "node:crypto";
import { bodyOf, foreign } from "./http.js";
import { mcp } from "./mcp.js";
import { Present } from "./present.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HERE = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const HERE_NAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);
const LARGEST = 1024 * 1024;
const MOST_SESSIONS = 64;
const MOST_LOOKS = 12;
const TOOLS = ["read", "do", "check", "guide"];

/** Whether the request does not come from this computer, to this computer by its own name. */
export function notLocal(request) {
	if (!HERE.has(request.socket?.remoteAddress ?? "")) return true;
	try {
		return !HERE_NAMES.has(new URL(`http://${request.headers.host}`).hostname);
	} catch {
		return true;
	}
}

function send(response, status, value, headers) {
	const body = value === null ? null : encoder.encode(JSON.stringify(value));
	response.writeHead(status, {
		...(body && { "content-type": "application/json; charset=utf-8", "content-length": body.length }),
		"cache-control": "no-store",
		...headers,
	});
	response.end(body ?? undefined);
}

/** Answers a function `(request, response)` that answers true when the request was for the agents. */
export function agentHandler(agents, { prefix = "/agent", largest = LARGEST } = {}) {
	const base = prefix.replace(/\/+$/, "");
	const present = new Present((project) => (project === undefined ? agents.rooms.tellAll?.({ e: "ai" }) : agents.rooms.tell?.(project, { e: "ai" })));
	agents.nameOf = (who) => present.name(who);
	/** A call of a program: the pages that show its project see that it works there. */
	const call = async (what, args, who) => {
		const asked = typeof args?.project === "string" && agents.rooms.isOpen?.(args.project) ? args.project : null;
		present.begins(who, asked, what, args);
		const answer = await agents.tool(what, args, who);
		if (answer.project) present.did(who, answer.project, what, args, answer.ok);
		return answer;
	};
	const protocol = mcp({ tool: call, met: (who, name) => present.met(who, name) });
	/** The programs that speak the protocol over HTTP, each an agent of its own: session to name. */
	const sessions = new Map();
	let count = 0;
	/** The last pictures that were looked at, by their number: as letters in an answer they would cost its reader far more than the rest. */
	const looks = new Map();
	let looked = 0;

	/** The answer with the address of each picture in the place of the picture. */
	const named = (answer, request) => {
		if (!answer?.results?.some((one) => one.image)) return answer;
		const at = [];
		const results = answer.results.map((one) => {
			if (!one.image) return one;
			looks.set(`${++looked}.png`, Buffer.from(one.image.data, "base64"));
			const { image, ...rest } = one;
			at.push(`http://${request.headers.host}${base}/look/${looked}.png`);
			return { ...rest, picture: at.at(-1) };
		});
		// Those of this answer all stay, however many they are.
		while (looks.size > Math.max(MOST_LOOKS, at.length)) looks.delete(looks.keys().next().value);
		return { ...answer, results, text: `${answer.text}\nThe picture to look at: ${at.join(" ")} (save it with curl -o, and open the file)` };
	};

	const json = async (request, response) => {
		const bytes = await bodyOf(request, response, largest, "This is too large for an agent's call.");
		if (!bytes.length) return {};
		try {
			return JSON.parse(decoder.decode(bytes));
		} catch {
			throw Object.assign(Error('The body is not JSON. Send an object, as {"ops":[{"do":"split","clip":"a1","at":3}]}.'), { status: 400 });
		}
	};

	const speak = async (request, response) => {
		if (request.method === "DELETE") {
			sessions.delete(request.headers["mcp-session-id"]);
			return send(response, 200, null);
		}
		// This server sends nothing by itself, so there is no stream to open.
		if (request.method !== "POST") return send(response, 405, null, { allow: "POST, DELETE" });
		let message;
		try {
			message = await json(request, response);
		} catch (error) {
			if (error.status !== 400) throw error;
			return send(response, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "The body is not JSON." } });
		}
		let session = request.headers["mcp-session-id"];
		const headers = {};
		if (!Array.isArray(message) && message?.method === "initialize") {
			session = randomUUID();
			count += 1;
			sessions.set(session, `mcp${count}`);
			if (sessions.size > MOST_SESSIONS) sessions.delete(sessions.keys().next().value);
			headers["mcp-session-id"] = session;
		}
		const name = sessions.get(session);
		// The one that was silent longest is forgotten first.
		if (name && sessions.delete(session)) sessions.set(session, name);
		const reply = await protocol(message, name ?? "agent");
		if (reply) send(response, 200, reply, headers);
		else send(response, 202, null, headers);
	};

	return async function handle(request, response) {
		const url = new URL(request.url, "http://server");
		if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return false;
		try {
			let what = url.pathname.slice(base.length + 1) || "guide";
			let topic = null;
			if (what.startsWith("guide/")) {
				try {
					topic = decodeURIComponent(what.slice(6));
				} catch {
					topic = what.slice(6);
				}
				what = "guide";
			}
			if (notLocal(request)) send(response, 403, { ok: false, why: "Only programs on this computer may ask for this." });
			else if (foreign(request)) send(response, 403, { ok: false, why: "Only this editor's own pages may ask for this." });
			else if (what === "mcp") await speak(request, response);
			else if (what === "at") {
				// Only a page knows it, and a browser puts on every POST of a page where it comes from.
				if (request.method !== "POST" || !request.headers.origin) return send(response, 403, { ok: false, why: "Only this editor's own pages may say where the person is. read tells it." }), true;
				agents.pointed(await json(request, response));
				send(response, 200, { ok: true });
			}
			else if (what === "now") send(response, 200, { ok: true, now: Date.now(), ...present.of(url.searchParams.get("project")) });
			else if (what.startsWith("look/")) {
				const picture = looks.get(what.slice(5));
				if (!picture) send(response, 404, { ok: false, why: "This picture is gone. Send media.look again." });
				else {
					response.writeHead(200, { "content-type": "image/png", "content-length": picture.length, "cache-control": "no-store" });
					response.end(picture);
				}
			}
			else if (!TOOLS.includes(what)) {
				// The name of an operation as an address, as /agent/media/list: the answer is the call that does it.
				const sent = request.method === "POST" ? await json(request, response).catch(() => null) : null;
				const fields = sent && typeof sent === "object" && !Array.isArray(sent) && !sent.ops ? sent : null;
				if (!response.headersSent) send(response, 404, { ok: false, why: agents.meant(what, { fields, at: base }) });
			}
			else if (request.method !== "GET" && request.method !== "POST") send(response, 405, { ok: false, why: "Send GET or POST." }, { allow: "GET, POST" });
			else {
				const { agent = "agent", program, inline, results, ...asked } = Object.fromEntries(url.searchParams);
				const sent = request.method === "POST" ? await json(request, response) : {};
				// A bare list is a list of operations.
				const args = Array.isArray(sent) ? { ...asked, ops: sent } : sent && typeof sent === "object" ? { ...asked, ...sent } : sent;
				if (topic !== null && args && typeof args === "object") args.topic = topic;
				// Operations posted to the first address are meant to be done.
				if (url.pathname === base && request.method === "POST" && args?.ops !== undefined) what = "do";
				if (program) present.met(agent, program);
				const answer = await call(what, args, agent);
				// Where the four calls are: only a program that came over HTTP needs to hear it.
				if (what === "guide" && answer.ok && !answer.topic)
					answer.text = `${answer.text}\nOver HTTP: GET ${base}/read, POST ${base}/do with {"ops":[...]}, GET ${base}/check, GET ${base}/guide/TOPIC.`;
				const whole = inline === undefined ? named(answer, request) : answer;
				// The same twice would cost a model that reads it twice as much. Which files it may be is only told whole there.
				if (inline === undefined && results === undefined && typeof whole?.text === "string" && !whole.results?.some(({ may }) => may)) delete whole.results;
				send(response, 200, whole);
			}
		} catch (error) {
			if (response.headersSent) response.end();
			else send(response, error?.status ?? 500, { ok: false, why: error?.status ? error.message : `The editor failed: ${error?.message ?? error}` });
		}
		return true;
	};
}
