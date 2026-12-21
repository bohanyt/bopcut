// Asking the editor's server to fetch something from the web, with its progress, over one connection
// (see streamRetrieve in server.ts).
import type { FetchProgress } from "@/media/convert-progress";

/** The `Accept` of a request answered as it goes, and the type of that answer. */
export const RETRIEVE_STREAM = "application/x-ndjson";

/** Sends `request` (a body of `POST /api/agent/retrieve`) and gives its answer; throws with the server's reason. */
export async function retrieve<T>(request: Record<string, unknown>, { signal, onProgress, fetchImpl = fetch }: {
	signal?: AbortSignal; onProgress?: (progress: FetchProgress) => void; fetchImpl?: typeof fetch;
} = {}): Promise<T> {
	const response = await fetchImpl("/api/agent/retrieve", {
		method: "POST", signal, headers: { "Content-Type": "application/json", Accept: RETRIEVE_STREAM }, body: JSON.stringify(request),
	});
	if (!response.ok || !response.body) throw new Error(`request failed (${response.status})`);
	let answer: { status: number; body: unknown } | undefined;
	const read = (line: string) => {
		if (!line.trim()) return;
		const message = JSON.parse(line) as { progress?: FetchProgress; status?: number; body?: unknown };
		if (message.progress) onProgress?.(message.progress);
		else if (typeof message.status === "number") answer = { status: message.status, body: message.body };
	};
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let rest = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		const lines = (rest + value).split("\n");
		rest = lines.pop() ?? "";
		lines.forEach(read);
	}
	read(rest);
	// A server stopped in the middle ends the reply without an answer.
	if (!answer) throw new Error("The editor's server did not answer");
	if (answer.status !== 200) throw new Error((answer.body as { error?: string } | undefined)?.error ?? `request failed (${answer.status})`);
	return answer.body as T;
}

/** Where a fetched file is read from. */
export const retrievedFileUrl = (path: string) => `/api/agent/file?p=${encodeURIComponent(path)}`;
