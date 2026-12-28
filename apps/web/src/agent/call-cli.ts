import { setTimeout as sleep } from "node:timers/promises";
import { callTool, cannotReach } from "./mcp-call";
import { nearest } from "./guide/ops";
import type { MAX_JOB_WAIT_SECONDS } from "./mcp-jobs";

type Fields = Record<string, unknown>;
type Tool = { name: string; title?: string; description?: string; inputSchema?: { properties?: Record<string, { type?: unknown }> } };
export type CallInput = { origin: string; tool: string; args: Fields; words?: string[]; given?: Fields } | { origin: string; tool?: string; about: true };

const LONGEST_WAIT: typeof MAX_JOB_WAIT_SECONDS = 50;

/** The JSON object in the file with what a tool takes. */
export function readCall(text: string): Fields {
	let file: unknown;
	try {
		file = JSON.parse(text.replace(/^\uFEFF/, ""));
	} catch (error) {
		throw new Error(`The file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error('The file must hold one JSON object with what the tool takes, such as {"name": "Homework", "characters": [...]}.');
	return file as Fields;
}

/** The `name=value` words of the command line. What the tool takes as text stays text (`query=2024`); another value is JSON where it can be, or else text. */
export function readWords(words: string[], tool?: Tool): Fields {
	return Object.fromEntries(words.map((word) => {
		const at = word.indexOf("=");
		if (at < 1) throw new Error(`Write ${word} as name=value, or put what the tool takes in a file: --file ARGS.json.`);
		const name = word.slice(0, at), value = word.slice(at + 1);
		if (tool?.inputSchema?.properties?.[name]?.type === "string") return [name, value];
		try {
			return [name, JSON.parse(value) as unknown];
		} catch {
			return [name, value];
		}
	}));
}

/** Why an answer is not a success; it stays out of what is printed. */
const PROBLEM = Symbol("problem");
export const callProblem = (answer: Fields): string | null => (answer as { [PROBLEM]?: string })[PROBLEM] ?? null;
const withProblem = (answer: Fields, problem: string): Fields => Object.defineProperty({ ...answer }, PROBLEM, { value: problem });
const isJson = (text: string) => {
	try {
		return JSON.parse(text) !== undefined;
	} catch {
		return false;
	}
};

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
		const tools = await toolList(origin, AbortSignal.timeout(Math.min(timeoutMs, 20_000)));
		if (!input.tool) return `${tools.map(({ name, title }) => title ? `${name}: ${title}` : name).join("\n")}\nWhat one takes: bun run agent call TOOL --about\n`;
		const tool = tools.find(({ name }) => name === input.tool);
		if (!tool) throw unknown(input.tool, tools);
		return { name: tool.name, description: tool.description, takes: tool.inputSchema };
	}
	const until = Date.now() + timeoutMs;
	const left = () => Math.max(0, until - Date.now());
	/** What the last tool said in lines of its own, not as JSON. */
	let lines: string | null = null;
	// The server ends its waits by itself: a request gets some seconds more than that for its answer.
	const ask = async (name: string, args: Fields, signal: AbortSignal) => {
		const answer = await callTool({ origin, name, args, signal }).catch((error) => {
			if (signal.aborted) throw new Error(`${name} did not answer in time. It may still go on in the editor's server: look before you call it again.`);
			throw cannotReach(origin, error);
		});
		lines = answer.failed || answer.text === null || isJson(answer.text) ? null : `${answer.text.trimEnd()}\n`;
		if (answer.value) return answer.failed ? withProblem(answer.value, String(answer.value.message ?? answer.value.error ?? answer.text ?? "The tool failed.")) : answer.value;
		if (lines) return {};
		if (/^Unknown tool: /.test(answer.error ?? "")) throw unknown(name, await toolList(origin, AbortSignal.timeout(20_000)));
		throw new Error(answer.error ?? "The server did not answer.");
	};
	const tool = input.words?.length ? (await toolList(origin, AbortSignal.timeout(Math.min(timeoutMs, 20_000)))).find(({ name }) => name === input.tool) : undefined;
	const args = { ...input.args, ...readWords(input.words ?? [], tool), ...input.given };
	let status = await ask(input.tool, args, AbortSignal.timeout(Math.max(1, left())));
	const jobId = status.jobId;
	// get_status and others say all there is in those lines; the data beside them holds less.
	if (typeof jobId !== "string") return lines ?? status;
	if (input.tool === "cancel_job") return status;
	const later = `Read its result with: bun run agent call get_job jobId=${jobId} waitSeconds=${LONGEST_WAIT}`;
	while (input.tool !== "get_job" && status.status === "running" && left() > 0) {
		await sleep(Math.min(500, left()));
		const waitSeconds = Math.min(LONGEST_WAIT, left() / 1000);
		status = await ask("get_job", { jobId, waitSeconds }, AbortSignal.timeout(waitSeconds * 1000 + 20_000)).catch((error) => {
			throw new Error(`${error instanceof Error ? error.message : String(error)} The job may still go on. ${later}`);
		});
	}
	if (status.status === "cancelled") return withProblem(status, String(status.message ?? "The job was cancelled."));
	return status.status === "running" && input.tool !== "get_job" ? { ...status, message: `The job goes on: it is ${String(status.stage)}. ${later}` } : status;
}
