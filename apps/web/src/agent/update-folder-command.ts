import { callTool } from "./mcp-call";

/** `update-project`: runs the `update_project` tool of the editor's server and waits for its result. */
export async function updateFolderCommand({ origin, projectId, folder, check }: { origin: string; projectId: string; folder: string; check: boolean }, { signal, onStage = () => {} }: { signal: AbortSignal; onStage?: (stage: string) => void }): Promise<unknown> {
	const ask = async (name: string, args: Record<string, unknown>) => {
		const { value, error } = await callTool({ origin, name, args, signal }).catch((error) => {
			if (signal.aborted) throw signal.reason;
			throw new Error(`Cannot reach the editor at ${origin}: ${error instanceof Error ? error.message : String(error)}`);
		});
		// A failed job is an answer too: it has its message.
		if (error !== null) throw new Error(typeof value?.message === "string" ? value.message : error);
		return value!;
	};
	let job = await ask("update_project", { projectId, folder, ...(check && { check }) });
	while (job.status === "running") {
		onStage(String(job.stage));
		job = await ask("get_job", { jobId: job.jobId, waitSeconds: 50 });
	}
	return check ? job : { ...(job.result as object), message: job.message };
}
