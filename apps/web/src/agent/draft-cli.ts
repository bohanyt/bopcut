import { setTimeout as sleep } from "node:timers/promises";
import { callTool, cannotReach } from "./mcp-call";
import type { MAX_DRAFT_WAIT_SECONDS } from "./mcp-drafts";

type Fields = Record<string, unknown>;
export type DraftInput = { origin: string; projectId: string } & ({ rev: string; detail?: "full" } | { draft: Fields; detail?: "full" });

const LONGEST_WAIT: typeof MAX_DRAFT_WAIT_SECONDS = 50;
const DRAFT_FIELDS = ["label", "sceneId", "basedOn", "atomic", "onConflict"] as const;

/** Asks a tool of the editor's server, as MCP clients do: the commands below and the tools stay one code. */
async function ask(origin: string, name: string, args: Fields, signal: AbortSignal) {
	return callTool({ origin, name, args, signal }).catch((error) => {
		if (signal.aborted) throw signal.reason;
		throw cannotReach(origin, error);
	});
}

/**
 * The draft in a file: a list of ops, one op, or an object with `ops`, as draft.json, `silence-plan` and `clean-takes`
 * have it. What the command line says (`given`) goes before what the file says.
 */
export function readDraft(text: string, projectId: string, given: Fields = {}): Fields {
	let file: unknown;
	try {
		file = JSON.parse(text.replace(/^\uFEFF/, ""));
	} catch (error) {
		throw new Error(`The draft is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	const object = file && typeof file === "object" && !Array.isArray(file) ? file as Fields : undefined;
	const ops = Array.isArray(file) ? file : Array.isArray(object?.ops) ? object.ops : typeof object?.op === "string" ? [object] : undefined;
	if (object?.ops === ops && ops?.length === 0) throw new Error("The draft has no ops: there is nothing to change.");
	if (!ops?.length) throw new Error('The draft has no ops. Give a list such as [{"op":"set","match":{"agentId":"A"},"start":2}], or an object with "ops".');
	const own: Fields = object?.ops === ops ? object : {};
	if (own.projectId !== undefined && own.projectId !== projectId) {
		throw new Error(`The draft is for project ${String(own.projectId)}, not ${projectId}.`);
	}
	return { ...Object.fromEntries(DRAFT_FIELDS.flatMap((name) => own[name] === undefined ? [] : [[name, own[name]]])), ...given, ops };
}

/** `draft`: sends ops, or reads a draft sent before, and waits for the editor's answer until the time is up. */
export async function draftCommand(input: DraftInput, { timeoutMs }: { timeoutMs: number }): Promise<Fields> {
	const { origin, projectId } = input;
	const detail = input.detail && { detail: input.detail };
	const until = Date.now() + timeoutMs;
	const left = () => Math.max(0, until - Date.now());
	// The server ends each wait by itself: a request gets some seconds more than that for its answer.
	const request = async (name: string, args: Fields, waitMs: number) => {
		const { value, error } = await ask(origin, name, { projectId, ...detail, ...args }, AbortSignal.timeout(waitMs + 20_000));
		if (!value) throw new Error(error ?? "The server did not answer the draft.");
		return value;
	};
	const look = (rev: string) => {
		const waitSeconds = Math.min(LONGEST_WAIT, left() / 1000);
		return request("get_draft_result", { rev, waitSeconds }, waitSeconds * 1000);
	};
	let status = "rev" in input ? await look(input.rev) : await request("submit_draft", input.draft, 20_000);
	while (status.answered !== true && left() > 0) {
		// With no editor to apply it, the server answers at once.
		await sleep(Math.min(1000, left()));
		status = await look(String(status.rev));
	}
	if (status.answered === true) return status;
	return { ...status, message: `${String(status.message).replace(/,? ?(then )?call get_draft_result.*$/i, "").replace(/\.?$/, ".")} ` +
		`Read it again with: bun run agent draft --project-id ${projectId} --rev ${String(status.rev)}` };
}

/** Why a draft's answer is not a success, or null when it applied. */
export const draftProblem = (status: Fields) => status.applied === true ? null : String(status.message ?? "The draft did not apply.");

/** `projects`: the projects of this editor with their IDs, newest first. */
export async function projectsCommand(origin: string, signal: AbortSignal): Promise<Fields> {
	const { value, error } = await ask(origin, "list_projects", {}, signal);
	if (!value) throw new Error(error ?? "The server did not list the projects.");
	return value;
}

/** `guide`: a few lines on one op, job or list, in place of reading the whole guide. It names tools as MCP clients have them, so the last line says how to run one here. */
export async function guideCommand(origin: string, topic: string | undefined, signal: AbortSignal): Promise<string> {
	const { text, error, failed } = await ask(origin, "guide", topic === undefined ? {} : { topic }, signal);
	if (failed || !text) throw new Error(error ?? "The server has no guide.");
	return `${text.trimEnd()}\nThe tools named here run in a terminal with: bun run agent call TOOL --file ARGS.json\n`;
}
