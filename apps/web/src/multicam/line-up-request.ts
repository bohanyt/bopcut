// Asks the server which recordings line up with each other by their sound (line-up-server.ts).
import type { LinedRecording } from "./line-up-answer";

const NO_ANSWER = "The sound comparison did not answer.";

export async function requestLineUp({ projectId, media, signal, fetchImpl = fetch }: {
	projectId: string; media: string[]; signal?: AbortSignal; fetchImpl?: typeof fetch;
}): Promise<LinedRecording[]> {
	const response = await fetchImpl("/api/agent/line-up", { method: "POST", headers: { "Content-Type": "application/json" }, signal, body: JSON.stringify({ projectId, media }) }).catch(() => {
		signal?.throwIfAborted();
		throw new Error(NO_ANSWER);
	});
	const answer = await response.json().catch(() => null) as { recordings?: LinedRecording[]; error?: string } | null;
	if (!response.ok || !answer?.recordings) throw new Error(answer?.error ?? NO_ANSWER);
	return answer.recordings;
}
