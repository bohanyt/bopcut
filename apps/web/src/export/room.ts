import { formatStorageBytes, readStorageQuotaStatus } from "@/services/storage/quota";
import type { ExportIssue } from "./index";

/** The most the sound of an export takes (bits per second). */
const AUDIO_BITRATE = 384_000;
/** The check never holds an export up for longer. */
const WAIT_MS = 5000;

/** About how large an export gets. The video's bitrate is a ceiling, so a calm picture makes a smaller file. */
export const estimateExportBytes = ({ videoBitrate, seconds, sound }: { videoBitrate: number; seconds: number; sound: boolean }) =>
	Math.ceil(((videoBitrate + (sound ? AUDIO_BITRATE : 0)) * seconds) / 8);

/** There is no room for the export on a disk it needs, said before its first frame. */
export class NoExportRoom extends Error {
	readonly issue: Extract<ExportIssue, { kind: "noRoom" }>;
	constructor({ needed, free }: { needed: number; free: number }) {
		super(`This export needs about ${formatStorageBytes({ bytes: needed })} of disk space, and ${formatStorageBytes({ bytes: free })} is free. Free some space, or export at a lower quality or size.`);
		this.name = "NoExportRoom";
		this.issue = { kind: "noRoom", needed, free };
	}
}

/**
 * Throws NoExportRoom when the browser's storage, or a disk of the computer the editor runs on, has no room for
 * an export of about `bytes` (see room-server.ts). What cannot be told does not stop the export.
 */
export async function checkExportRoom({ bytes, saved, hidden, signal, request = fetch, quota = readStorageQuotaStatus }: {
	bytes: number;
	/** The video goes to the exports folder, not to the person's downloads. */
	saved: boolean;
	/** It is made in the hidden browser. */
	hidden: boolean;
	signal: AbortSignal;
	request?: typeof fetch;
	quota?: typeof readStorageQuotaStatus;
}): Promise<void> {
	const { availableBytes } = await quota().catch(() => ({ availableBytes: null }));
	if (availableBytes !== null && bytes > availableBytes) throw new NoExportRoom({ needed: bytes, free: availableBytes });
	let missing: unknown;
	try {
		const query = `bytes=${bytes}${saved ? "&saved" : ""}${hidden ? "&hidden" : ""}`;
		const answer = await request(`/api/agent/export-room?${query}`, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]) });
		missing = answer.ok ? ((await answer.json()) as { missing?: unknown }).missing : null;
	} catch {
		signal.throwIfAborted();
		return;
	}
	const { needed, free } = (missing ?? {}) as { needed?: unknown; free?: unknown };
	if (typeof needed === "number" && typeof free === "number") throw new NoExportRoom({ needed, free });
}
