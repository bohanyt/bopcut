import { setTimeout as sleep } from "node:timers/promises";
import { callTool, cannotReach } from "./mcp-call";
import { nearest } from "./guide/ops";
import type { MAX_JOB_WAIT_SECONDS } from "./mcp-jobs";

type Fields = Record<string, unknown>;
type Tool = { name: string; title?: string; description?: string; inputSchema?: unknown };
export type CallInput = { origin: string; tool: string; args: Fields } | { origin: string; tool?: string; about: true };

const LONGEST_WAIT: typeof MAX_JOB_WAIT_SECONDS = 50;

/** What a tool gets: the object in the file, and over it the `name=value` words of the command line (a value is JSON where it can be, or else text). */
export function readCall(text: string | undefined, words: string[], given: Fields = {}): Fields {
	let file: unknown = {};
	if (text !== undefined) {
		try {
			file = JSON.parse(text.replace(/^\uFEFF/, ""));
		} catch (error) {
			throw new Error(`The file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error('The file must hold one JSON object with what the tool takes, such as {"name": "Homework", "characters": [...]}.');
	}
	const own = Object.fromEntries(words.map((word) => {
		const at = word.indexOf("=");
		if (at < 1) throw new Error(`Write ${word} as name=value, or put what the tool takes in a file: --file ARGS.json.`);
		const value = word.slice(at + 1);
		try {
			return [word.slice(0, at), JSON.parse(value) as unknown];
		} catch {
			return [word.slice(0, at), value];
		}
	}));
	return { ...file as Fields, ...own, ...given };
}

async function toolList(origin: string, signal: AbortSignal): Promise<Tool[]> {
	const response = await fetch(new URL("/api/mcp", origin), {
		method: "POST", headers: { "Content-Type": "application/json" }, signal, redirect: "error",
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
	}).catch((error) => { throw signal.aborted ? signal.reason : cannotReach(origin, error); });
	const tools = (await response.json().catch(() => null))?.result?.tools;
	if (!Array.isArray(tools)) throw new Error("The server did not list its tools. Start this version of the editor and retry.");
	return tools;
}

/** `call`: runs any MCP tool from a terminal and waits for its job. Without a tool it lists them; with `--about`, it says what one takes. */
export async function callCommand(input: CallInput, { timeoutMs }: { timeoutMs: number }): Promise<Fields | string> {
	const { origin } = input;
	const unknown = (name: string, tools: Tool[]) => {
		const near = nearest(name.replaceAll("-", "_"), tools.map((tool) => tool.name));
		return new Error(`There is no tool ${name}.${near ? ` Did you mean ${near}?` : ""} bun run agent call lists them.`);
	};
	if ("about" in input) {
		const tools = await toolList(origin, AbortSignal.timeout(20_000));
		if (!input.tool) return `${tools.map(({ name, title }) => title ? `${name}: ${title}` : name).join("\n")}\nWhat one takes: bun run agent call TOOL --about\n`;
		const tool = tools.find(({ name }) => name === input.tool);
		if (!tool) throw unknown(input.tool, tools);
		return { name: tool.name, description: tool.description, takes: tool.inputSchema };
	}
	const until = Date.now() + timeoutMs;
	const left = () => Math.max(0, until - Date.now());
	// The server ends its waits by itself: a request gets some seconds more than that for its answer.
	const ask = async (name: string, args: Fields, signal: AbortSignal) => {
		const answer = await callTool({ origin, name, args, signal }).catch((error) => {
			if (signal.aborted) throw new Error(`${name} did not answer in time. It may still go on in the editor's server: look before you call it again.`);
			throw cannotReach(origin, error);
		});
		if (answer.value) return answer.value;
		// A tool that answers in plain words.
		if (!answer.failed && answer.text !== null) return { message: answer.text };
		if (/^Unknown tool: /.test(answer.error ?? "")) throw unknown(name, await toolList(origin, AbortSignal.timeout(20_000)));
		throw new Error(answer.error ?? "The server did not answer.");
	};
	let status = await ask(input.tool, input.args, AbortSignal.timeout(Math.max(left(), 60_000)));
	const jobId = status.jobId;
	if (typeof jobId !== "string" || input.tool === "get_job" || input.tool === "cancel_job") return status;
	while (status.status === "running" && left() > 0) {
		await sleep(Math.min(500, left()));
		const waitSeconds = Math.min(LONGEST_WAIT, left() / 1000);
		status = await ask("get_job", { jobId, waitSeconds }, AbortSignal.timeout(waitSeconds * 1000 + 20_000));
	}
	if (status.status !== "running") return status;
	return { ...status, message: `The job goes on: it is ${String(status.stage)}. Read its result with: bun run agent call get_job jobId=${jobId} waitSeconds=${LONGEST_WAIT}` };
}

/** Why the answer of a called tool is not a success, or null. A draft that still waits is neither. */
export const callProblem = (status: Fields, cancelling = false) => status.status === "failed" || (status.status === "cancelled" && !cancelling) || (status.applied === false && status.answered === true)
	? String(status.message ?? "The tool failed.") : null;
