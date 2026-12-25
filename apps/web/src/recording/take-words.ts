// Word timings for a take after it is saved, fetched in the background through the editor's server
// (which holds the speech-to-text key). With words, resizing a take snaps to word edges, a cut inside
// a word warns, and the agent's transcript tools can read the take.
import { toast } from "sonner";
import { create } from "zustand";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { storageService } from "@/services/storage/service";

/** What the editor needs: the media it has, and a way to give a media its words. */
export type TakeWordsEditor = {
	media: {
		getAssets(): ReadonlyArray<{ id: string; words?: SourceWord[] }>;
		setMediaWords(args: { id: string; words: SourceWord[] | undefined }): void;
	};
	project: { getActiveOrNull(): { metadata: { id: string } } | null };
};

type Deps = {
	fetchImpl?: typeof fetch;
	store?: (args: { projectId: string; id: string; words: SourceWord[] }) => Promise<void>;
	/** Says that a take's words could not be had: by default a toast naming the take. */
	warn?: (detail: string, take: { mediaId: string; name: string }) => void;
};

/** A take whose words are being fetched, or could not be. A take with words has them on its media. */
export type TakeWordsStatus = "transcribing" | "failed";
/** The word status of takes by media id, for the mark on a take's clip. */
export const useTakeWordsStatus = create<Record<string, TakeWordsStatus>>(() => ({}));

/** A take asked for words: waiting its turn, or heard now (in parts, for a long recording). Cancel stops it. */
export type TakeWordsRun = { name: string; projectId: string; waiting: boolean; part?: number; parts?: number };
/** The takes asked for words that are not done, by media id, for the progress in the Media tab. */
export const useTakeWordsRuns = create<Record<string, TakeWordsRun>>(() => ({}));
const stops = new Map<string, AbortController>();

function setRun(mediaId: string, run: Partial<TakeWordsRun> | null) {
	useTakeWordsRuns.setState((current) => {
		const { [mediaId]: was, ...rest } = current;
		// Updated in place, so the list keeps the order the files were asked in.
		return run && was ? { ...current, [mediaId]: { ...was, ...run } } : rest;
	}, true);
}

/**
 * Stops getting a take's words, waiting or heard now: the take is left without words, not failed, and
 * leaves the progress at once (a waiting one would otherwise stay until its turn comes).
 */
export function cancelTakeWords(mediaId: string) {
	const stop = stops.get(mediaId);
	if (!stop) return;
	stop.abort();
	stops.delete(mediaId);
	setRun(mediaId, null);
	setStatus(mediaId, null);
}

function setStatus(mediaId: string, status: TakeWordsStatus | null) {
	useTakeWordsStatus.setState((current) => {
		const { [mediaId]: _, ...rest } = current;
		return status ? { ...rest, [mediaId]: status } : rest;
	}, true);
}

let available: Promise<boolean> | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** Whether the server has a speech-to-text service set up. A yes is kept for the page; a no is asked again, as a key can be added meanwhile. */
export function wordsServiceAvailable(fetchImpl: typeof fetch = fetch): Promise<boolean> {
	return isAvailable(fetchImpl);
}

function isAvailable(fetchImpl: typeof fetch): Promise<boolean> {
	available ??= fetchImpl("/api/agent/words", { cache: "no-store" })
		.then((response) => response.json())
		.then((body) => (body as { available?: unknown })?.available === true)
		.catch(() => false)
		.then((is) => {
			if (!is) available = null;
			return is;
		});
	return available;
}

/** One toast for each take that failed, named, so a second failure is not just a dot on its clip. */
function warnTake(detail: string, { mediaId, name }: { mediaId: string; name: string }) {
	const t = getBrowserTranslator();
	toast.warning(t("recording.wordsFailedFor", { name }), { id: `take-words-${mediaId}`, description: localizeErrorDetail(detail, t) });
}

/**
 * Fetches the words of a saved take, one take at a time. Nothing happens without a service, or when
 * the take already has words. The words are stored for the take's project; the editor shows them
 * when that project is still open.
 */
export function requestTakeWords(editor: TakeWordsEditor, take: { projectId: string; mediaId: string; name: string }, deps: Deps = {}): Promise<void> {
	// Asked again while it waits or runs: the one asked first goes on.
	if (stops.has(take.mediaId)) return Promise.resolve();
	const stop = new AbortController();
	stops.set(take.mediaId, stop);
	useTakeWordsRuns.setState((current) => ({ ...current, [take.mediaId]: { name: take.name, projectId: take.projectId, waiting: true } }), true);
	const run = queue.catch(() => {}).then(() => fetchTakeWords(editor, take, deps, stop.signal));
	queue = run;
	return run.catch((error) => {
		// Cancelled: cancelTakeWords has cleared it, and the take may be asked for again by now.
		if (stop.signal.aborted) return;
		setStatus(take.mediaId, "failed");
		console.error("Take words failed:", error);
	}).finally(() => {
		if (stops.get(take.mediaId) !== stop) return;
		stops.delete(take.mediaId);
		setRun(take.mediaId, null);
	});
}

/** The words answer, read as lines of progress then the answer when the server sends them (see handleWords). */
async function readAnswer(response: Response, onPart: (part: number, parts: number) => void): Promise<{ ok: boolean; status: number; body: { words?: unknown; error?: unknown } | null }> {
	if (!response.headers.get("content-type")?.includes("application/x-ndjson") || !response.body) {
		const body = await response.json().catch(() => null) as { words?: unknown; error?: unknown } | null;
		return { ok: response.ok, status: response.status, body };
	}
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffered = "";
	let last: { words?: unknown; error?: unknown; status?: unknown } | null = null;
	for (;;) {
		const { done, value } = await reader.read();
		buffered += value ?? "";
		const lines = buffered.split("\n");
		buffered = done ? "" : lines.pop() ?? "";
		for (const line of lines) {
			if (!line.trim()) continue;
			let parsed: Record<string, unknown>;
			try {
				parsed = JSON.parse(line) as Record<string, unknown>;
			} catch {
				continue;
			}
			if (typeof parsed.part === "number" && typeof parsed.parts === "number") onPart(parsed.part, parsed.parts);
			else last = parsed;
		}
		if (done) break;
	}
	const status = typeof last?.status === "number" ? last.status : last ? 200 : 502;
	return { ok: status < 400, status, body: last };
}

async function fetchTakeWords(editor: TakeWordsEditor, { projectId, mediaId, name }: { projectId: string; mediaId: string; name: string }, deps: Deps, signal: AbortSignal) {
	const fetchImpl = deps.fetchImpl ?? fetch;
	// Checked after the answer about the service: Cancel may come while it is asked.
	if (!(await isAvailable(fetchImpl)) || signal.aborted) return;
	const open = () => editor.project.getActiveOrNull()?.metadata.id === projectId;
	if (open() && editor.media.getAssets().find((asset) => asset.id === mediaId)?.words?.length) return;
	setStatus(mediaId, "transcribing");
	setRun(mediaId, { waiting: false });
	let answer: Awaited<ReturnType<typeof readAnswer>>;
	try {
		const response = await fetchImpl("/api/agent/words", {
			method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" }, body: JSON.stringify({ projectId, mediaId, name }), signal,
		});
		answer = await readAnswer(response, (part, parts) => setRun(mediaId, { part, parts }));
	} catch (error) {
		if (signal.aborted) throw error;
		// The connection broke (the server stopped, the network went away): said for the take like any failure.
		answer = { ok: false, status: 0, body: { error: error instanceof Error ? error.message : String(error) } };
	}
	const { ok, status, body } = answer;
	const words = ok ? parseSourceWords(body?.words) : null;
	if (signal.aborted) return;
	if (!words) {
		setStatus(mediaId, "failed");
		(deps.warn ?? warnTake)(typeof body?.error === "string" ? body.error : `HTTP ${status}`, { mediaId, name });
		return;
	}
	await (deps.store ?? ((args) => storageService.setMediaWords(args)))({ projectId, id: mediaId, words });
	if (open() && editor.media.getAssets().some((asset) => asset.id === mediaId)) editor.media.setMediaWords({ id: mediaId, words });
	setStatus(mediaId, null);
}

/** An agent got the words of a recording on the server (the `words` event of the tab's stream): shown here without a reload. */
export async function showStoredWords(editor: TakeWordsEditor, projectId: string, data: unknown, read: typeof storageService.readMediaWords = (args) => storageService.readMediaWords(args)): Promise<void> {
	const id = (data as { mediaId?: unknown } | null)?.mediaId;
	if (typeof id !== "string") return;
	const words = await read({ projectId, id });
	if (!words || editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
	editor.media.setMediaWords({ id, words });
	setStatus(id, null);
}

/** For tests: forget the answer about the service and any queued take. */
export function resetTakeWords() {
	available = null;
	queue = Promise.resolve();
	for (const stop of stops.values()) stop.abort();
	stops.clear();
	useTakeWordsStatus.setState({}, true);
	useTakeWordsRuns.setState({}, true);
}
