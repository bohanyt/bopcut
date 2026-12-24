// Cut out character: an anime character or a VTuber out of a normal recording, with no green screen and nothing to
// install. A hidden browser runs the model on the graphics card (character-matte.ts) and sends back a matte, which
// `cutoutCommand` joins with the picture as it does a matting command's. The model is ISNet trained on anime characters
// (skytnt/anime-seg, Apache-2.0); this server downloads it once, when it is first needed, into its data folder.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { runBackgroundProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { dataRoot, renameWithRetry } from "@/services/storage/server/files";
import { cutoutCommand, type CutoutInput, type MatteMaker } from "./cutout";
import { launchBrowser, type RunningBrowser } from "./hidden-browser";
import type { Area } from "./matte-shape";
import { readJsonLimited, TOO_LARGE } from "./request-body";
import { clipOutputName } from "./tool-route";

/** The longest range one run cuts out: every frame goes through the model. */
export const MAX_CHARACTER_SECONDS = 5 * 60;
export const CHARACTER_MODEL = {
	// One version of the file, so it cannot change under us; its size and hash are checked too.
	url: "https://huggingface.co/skytnt/anime-seg/resolve/493cb60893f47441b26ec4fb9a306bce9e342982/isnetis.onnx",
	file: "anime-seg.onnx", bytes: 176_069_933, sha256: "f15622d853e8260172812b657053460e20806f04b9e05147d49af7bed31a6e99",
};
/** A matte is far smaller than this: the page sends one of at most MAX_CHARACTER_SECONDS. */
const MAX_MATTE_BYTES = 2 * 1024 ** 3;

type Progress = (stage: string) => void;
type Launch = (url: string, profile: string) => RunningBrowser;
type Pending = { range: string; matte: string; model: string; still: boolean; area?: Area; stage: Progress; settle: (error: string | null) => void };
// Route modules can be separate copies: what waits is kept on the process.
const store = globalThis as typeof globalThis & { __bopcutMattes?: { pending: Map<string, Pending>; tail: Promise<unknown>; queued: number; runs: Map<string, string> } };
const state = (store.__bopcutMattes ??= { pending: new Map(), tail: Promise.resolve(), queued: 0, runs: new Map() });

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The model's file on this computer, downloaded the first time. A download that breaks off leaves nothing. */
export async function characterModel({ signal, stage = () => {}, folder = path.join(dataRoot(), ".models"), model = CHARACTER_MODEL, fetchImpl = fetch }: {
	signal?: AbortSignal; stage?: Progress; folder?: string; model?: typeof CHARACTER_MODEL; fetchImpl?: typeof fetch;
} = {}): Promise<string> {
	const file = path.join(folder, model.file);
	if (await fs.stat(file).then(({ size }) => size === model.bytes, () => false)) return file;
	const megabytes = Math.round(model.bytes / 1e6);
	stage(`downloading the model, once (0 of ${megabytes} MB)`);
	const response = await fetchImpl(model.url, { signal }).catch((error) => {
		signal?.throwIfAborted();
		throw new Error(`The model could not be downloaded from huggingface.co (${messageOf(error)}). Check the internet connection and try again.`);
	});
	if (!response.ok || !response.body) throw new Error(`The model could not be downloaded from huggingface.co (HTTP ${response.status}). Try again later.`);
	await fs.mkdir(folder, { recursive: true });
	const part = `${file}.${randomUUID()}.tmp`, hash = createHash("sha256");
	let read = 0, said = 0;
	try {
		await pipeline(Readable.fromWeb(response.body as never), new Transform({
			transform(chunk: Buffer, _encoding, done) {
				hash.update(chunk);
				read += chunk.length;
				const now = Math.floor(read / 1e6);
				if (now >= said + 2) stage(`downloading the model, once (${said = now} of ${megabytes} MB)`);
				done(read > model.bytes ? new Error("The model is not the file it should be.") : null, chunk);
			},
		}), createWriteStream(part), { signal });
		if (read !== model.bytes || hash.digest("hex") !== model.sha256) throw new Error("The model is not the file it should be. Try again later.");
		await renameWithRetry(part, file, signal);
	} finally {
		await fs.rm(part, { force: true });
	}
	return file;
}

/** An area to cut out of, in fractions of the picture; throws for what is not one. */
export function readArea(value: unknown): Area | undefined {
	if (value === undefined) return undefined;
	const { x, y, width, height } = isObject(value) ? value : {};
	const each = [x, y, width, height];
	if (!each.every((part): part is number => typeof part === "number" && part >= 0 && part <= 1) || each[2] < 0.02 || each[3] < 0.02 || each[0] + each[2] > 1.0001 || each[1] + each[3] > 1.0001) {
		throw new Error("Pass area as {x, y, width, height} in fractions of the picture from its top left, inside it.");
	}
	return { x: each[0], y: each[1], width: each[2], height: each[3] };
}

/** Runs one at a time: two would only share the graphics card. */
async function inTurn<T>(signal: AbortSignal, stage: Progress, run: () => Promise<T>): Promise<T> {
	if (state.queued++) stage("waiting for another cutout");
	const mine = state.tail.then(() => { signal.throwIfAborted(); return run(); }).finally(() => { state.queued--; });
	state.tail = mine.catch(() => {});
	return mine;
}

/** Makes the matte of a range in a hidden browser. */
export function characterMatteMaker({ origin, area, stage = () => {}, launch = launchBrowser, model = characterModel, profileRoot = dataRoot() }: {
	origin: string; area?: Area; stage?: Progress; launch?: Launch; model?: typeof characterModel; profileRoot?: string;
}): MatteMaker {
	return ({ range, matte, still }, signal) => inTurn(signal, stage, async () => {
		const file = await model({ signal, stage });
		const key = randomUUID();
		let browser: RunningBrowser | undefined, onAbort = () => {};
		try {
			const answer = new Promise<string | null>((resolve) => {
				state.pending.set(key, { range, matte, model: file, still, area, stage, settle: resolve });
				onAbort = () => resolve("Cancelled.");
				signal.addEventListener("abort", onAbort, { once: true });
			});
			stage("opening the hidden browser");
			const profile = path.join(profileRoot, ".matte-browser");
			await fs.mkdir(profile, { recursive: true });
			signal.throwIfAborted();
			browser = launch(new URL(`/agent/matte/${key}`, origin).href, profile);
			const closed = browser.exited.then((exit) => `The hidden browser closed before the character was cut out${exit?.error ? `: ${exit.error}` : ""}. Close other programs that use the graphics card and try again.`);
			const failure = await Promise.race([answer, closed]);
			signal.throwIfAborted();
			if (failure !== null) throw new Error(failure);
		} finally {
			signal.removeEventListener("abort", onAbort);
			state.pending.delete(key);
			await browser?.stop().catch(() => {});
		}
	});
}

/** Cuts the character out of a range of a video, or out of a picture (or an `area` of it): cutouts/<name>.webm or .png, as `cutoutCommand` writes them. */
export function cutOutCharacter({ area, ...input }: CutoutInput & { area?: Area }, filesRoot: string, signal: AbortSignal, { origin, stage, launch, model, ...tools }: {
	origin: string; stage?: Progress; launch?: Launch; model?: typeof characterModel; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[];
}) {
	if (input.start !== undefined && input.end !== undefined && input.end - input.start > MAX_CHARACTER_SECONDS) {
		throw new Error(`Cut a character out of at most ${MAX_CHARACTER_SECONDS / 60} minutes at a time: pass start and end.`);
	}
	// ffmpeg reads the range first and writes the cutout last; each may wait for other work on this computer.
	stage?.("getting the clip ready");
	const matteOf = characterMatteMaker({ origin, area, stage, launch, model });
	return cutoutCommand(input, filesRoot, signal, { ...tools, maxSeconds: MAX_CHARACTER_SECONDS, maker: async (files, active) => {
		await matteOf(files, active);
		stage?.("putting the cutout together");
	} });
}

/** GET /api/agent/matte/<key>?file=video|model, for the hidden browser. */
export async function matteFileResponse(req: Request, key: string): Promise<Response> {
	const pending = state.pending.get(key), wanted = new URL(req.url).searchParams.get("file");
	const file = pending && (wanted === "video" ? pending.range : wanted === "model" ? pending.model : null);
	if (!file) return Response.json({ error: "No cutout waits under this key." }, { status: 404 });
	const { size } = await fs.stat(file);
	return new Response(Readable.toWeb(createReadStream(file)) as never, { headers: {
		"Content-Type": wanted === "video" ? "video/mp4" : "application/octet-stream", "Content-Length": String(size), "Cache-Control": "no-store",
		...(pending.still && { "X-Bopcut-Still": "1" }), ...(pending.area && { "X-Bopcut-Area": JSON.stringify(pending.area) }),
	} });
}

/** POST /api/agent/matte/<key>: `{stage}`, `{done, total}` or `{error}` as JSON, or the matte itself. */
export async function matteReportResponse(req: Request, key: string): Promise<Response> {
	const pending = state.pending.get(key);
	if (!pending) return Response.json({ error: "No cutout waits under this key." }, { status: 404 });
	if (req.headers.get("content-type") === "application/octet-stream") {
		if (!req.body || Number(req.headers.get("content-length") ?? 0) > MAX_MATTE_BYTES) return Response.json({ error: "Send the matte." }, { status: 400 });
		try {
			await pipeline(Readable.fromWeb(req.body as never), createWriteStream(pending.matte));
		} catch (error) {
			pending.settle(`The matte could not be saved: ${messageOf(error)}`);
			return Response.json({ error: messageOf(error) }, { status: 500 });
		}
		pending.settle(null);
		return Response.json({ ok: true });
	}
	const read = await readJsonLimited(req, 64 * 1024), body = read === TOO_LARGE || !isObject(read) ? {} : read;
	if (typeof body.stage === "string") pending.stage(body.stage.slice(0, 200));
	else if (typeof body.done === "number" && typeof body.total === "number" && body.total > 0) pending.stage(`cutting out (${Math.floor((100 * body.done) / body.total)}%)`);
	else if (typeof body.error === "string") pending.settle(body.error.slice(0, 2000) || "The character could not be cut out.");
	else return Response.json({ error: "Send {stage}, {done, total} or {error}." }, { status: 400 });
	return Response.json({ ok: true });
}

const ID = /^[\w-]{1,128}$/;

/** GET /api/agent/character?run=<id>: what the editor's cutout of that id is doing now, for its notice. */
export function handleCharacterGet(req: Request): Response {
	return Response.json({ stage: state.runs.get(new URL(req.url).searchParams.get("run") ?? "") ?? null }, { headers: { "Cache-Control": "no-store" } });
}

/** POST /api/agent/character `{projectId, mediaId, start?, end?, area?, run?}` (source seconds; no range for a picture): the editor's Cut out character. */
export async function handleCharacterPost(req: Request, { filesRoot, ...options }: {
	filesRoot: string; launch?: Launch; model?: typeof characterModel; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[];
}): Promise<Response> {
	const read = await readJsonLimited(req, 64 * 1024), { projectId, mediaId, start, end, area, run } = isObject(read) ? read : {};
	const picture = start === undefined && end === undefined;
	if (typeof projectId !== "string" || !ID.test(projectId) || typeof mediaId !== "string" || !ID.test(mediaId) || (run !== undefined && (typeof run !== "string" || !ID.test(run))) ||
		(!picture && (typeof start !== "number" || !(start >= 0) || typeof end !== "number" || !(end > start)))) {
		return Response.json({ error: "Pass projectId, mediaId, and start and end in seconds of the source." }, { status: 400 });
	}
	const background: Runner = (command, args, signal, root) => runBackgroundProcess(command, args, signal ?? req.signal, root ?? filesRoot);
	try {
		const result = await cutOutCharacter({
			name: `${clipOutputName(projectId, mediaId, picture ? -1 : start as number, picture ? -1 : end as number)}-character`,
			projectId, media: mediaId, ...(!picture && { start: start as number, end: end as number }), area: readArea(area), replace: true,
		}, filesRoot, req.signal, { runner: background, ...options, origin: new URL(req.url).origin, stage: (stage) => { if (typeof run === "string") state.runs.set(run, stage); } });
		return Response.json(result, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		if (req.signal.aborted) return Response.json({ error: "Cancelled." }, { status: 499 });
		return Response.json({ error: messageOf(error) || "The character could not be cut out." }, { status: 400 });
	} finally {
		if (typeof run === "string") state.runs.delete(run);
	}
}
