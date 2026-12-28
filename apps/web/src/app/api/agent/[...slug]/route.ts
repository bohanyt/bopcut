// Local OpenCut <-> agent bridge (AI/scripts). For local development only (127.0.0.1).
//
// AGENT_WORKSPACE   agent workspace: bundle/bundle.json, sync/<projectId>.json,
//                   project.json (last synced project), draft.json, draft-result.json
// AGENT_FILES_ROOT  bundle asset root (default = AGENT_WORKSPACE). Files outside this root are not served.
import { promises as fs } from "node:fs";
import path from "node:path";
import { handleRetrieve, streamRetrieve } from "@/retrieval/server";
import { RETRIEVE_STREAM } from "@/retrieval/client";
import { handleGif } from "@/media/gif-server";
import { handlePhoto } from "@/media/photo-server";
import { handleBuilding } from "@/minecraft/building-server";
import { handleGifExport } from "@/export/gif-export-server";
import { handleVideoJoin } from "@/media/split-upload-server";
import { handleConvertCheck, handleVideoConvert } from "@/media/video-convert-server";
import { FETCH_ID_HEADER, handleConvertProgress } from "@/media/convert-progress";
import { handleSfx, libraryPreviewFile } from "@/sounds/sfx-server";
import { handleImages } from "@/retrieval/commons";
import { MUSIC_LIBRARY, handleMusic } from "@/sounds/music-server";
import { handleDuck } from "@/sounds/duck-server";
import { MAX_SELECTION_BYTES, parseSelectionPayload } from "@/agent/selection-payload";
import { noteAppliedDraft, recordDraftResult } from "@/agent/draft-store";
import { nextDraftResponse, putAwayDraft } from "@/agent/draft-queue";
import { type HandOver, handleEditing, handlePreviewUse, handleWake, isPersonsTabOpen } from "@/agent/wake-server";
import { HAND_OVER_WAIT_MS, handOverToTab } from "@/agent/hidden-editor";
import { isForeignOrigin, refusedResponse } from "@/agent/origin";
import { atomicWrite, streamMediaFile } from "@/services/storage/server/files";
import { storedRevision } from "@/services/storage/server/projects";
import { handleExportRoom } from "@/export/room-server";
import { handleExportFile, handleExportResult, readJsonLimited, readTextLimited, TOO_LARGE, tooLargeResponse } from "@/agent/export-server";
import { handleCli } from "@/agent/cli-api";
import { inside as resolveInsideRoot } from "@/agent/inside";
import { renderPresence, renderRequest, renderWorker } from "@/agent/render-server";
import { bundleResponse, markBundleImported, readInbox } from "@/agent/inbox";
import { importReportResponse, importedBundleResponse } from "@/agent/bundle-import-server";
import { handleCharacterGet, handleCharacterPost, matteFileResponse, matteReportResponse } from "@/agent/character-cutout";
import { handleHeldPost } from "@/agent/held-route";
import { handleAccounts } from "@/accounts/server";
import { handleScriptGet, handleScriptPut } from "@/agent/script-server";
import { bannedMediaOf } from "@/agent/asset-facts-server";
import { handleTimelineWords, handleWords } from "@/transcription/hosted-words-server";
import { handleLinkTranscript } from "@/transcription/link-transcript";
import { handleGlossaryGet, handleGlossaryPost } from "@/transcription/glossary-server";
import { handleSetup } from "@/setup/setup-server";
import { handleExtension } from "@/agent/desktop-extension";
import { mcpPresence, projectActivity } from "@/agent/mcp-presence";
import { handleBriefGet, handleBriefPost } from "@/brief/brief-route";
import { handleCandidatesGet, handleCandidatesPost } from "@/candidates/candidates-route";
import { handleFrameUpload, handleFramesResult } from "@/agent/frames-server";
import { servedFile } from "@/retrieval/tool-scratch";
import { claimDraftRev } from "@/agent/draft-claims";
import { writeSyncSnapshot } from "@/agent/sync-write";
import { handleToolGet, handleToolPost } from "@/agent/tool-route";
import { handleBlender } from "@/agent/blender-server";
import { handleLineUp } from "@/multicam/line-up-server";
import { handleBeats } from "@/agent/music-beats-server";
import { handleOwnVoicesGet, handleVoiceGet, handleVoicePost } from "@/agent/voice-route";

const WORKSPACE = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(process.cwd(), "..", "..", "workspace"));
// Read each time, as the storage route does: a test may set it after this module is loaded.
const agentFilesRoot = () => path.resolve(process.env.AGENT_FILES_ROOT ?? WORKSPACE);
const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".mkv": "video/x-matroska", ".ts": "video/mp2t", ".m2ts": "video/mp2t", ".webm": "video/webm", ".mov": "video/quicktime", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif", ".heic": "image/heic", ".heif": "image/heif", ".hif": "image/heif", ".hdr": "image/vnd.radiance", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac", ".aac": "audio/aac", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".vrm": "model/gltf-binary", ".obj": "model/obj", ".stl": "model/stl", ".dae": "model/vnd.collada+xml", ".json": "application/json", ".lottie": "application/zip", ".cube": "text/plain; charset=utf-8" };
/**
 * A file from the files root or a library folder, streamed from disk: media files can be gigabytes.
 * Links are followed, except into the private tool scratch, and the resolved file is the one read.
 */
const fileResponse = async (req: Request, file: string) => {
	const served = await servedFile(file);
	if (!served) return new Response(null, { status: 404 });
	return streamMediaFile(
		served, TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", req.headers.get("range"), req.signal,
		{ "Cross-Origin-Resource-Policy": "same-origin" },
	);
};
const json = (data: Buffer | string) => new Response(typeof data === "string" ? data : new Uint8Array(data), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

const inside = (rel: string) => resolveInsideRoot(agentFilesRoot(), rel);

// Unique temp file, rename retried on transient Windows locks, writes to one file queued.
const writeAtomic = atomicWrite;

/**
 * Browser requests must come from the editor's own origin (same host and port). A page on another site,
 * or on another local port, cannot trigger agent actions. Clients that send no Origin (CLIs) are allowed.
 */
const foreignOrigin = isForeignOrigin;

/**
 * A request body read as JSON, up to `max` bytes (16 MB by default): null when it is not JSON (a cut-off
 * or damaged body answers 400, not a crash), TOO_LARGE past the limit.
 */
async function jsonBody(req: Request, max = 16 * 1024 * 1024): Promise<unknown> {
	return readJsonLimited(req, max);
}
/** The body of a sound, image or retrieval request (a few fields): null when it is not JSON or is over 1 MB. */
async function smallBody(req: Request): Promise<unknown> {
	const body = await readJsonLimited(req, 1024 * 1024);
	return body === TOO_LARGE ? null : body;
}
/** A tab has the project open: the hidden editor leaves it, and the tab hears which copy is saved. */
const handOver: HandOver = async (projectId, again) => {
	if (!(await handOverToTab({ projectId, workspace: WORKSPACE, waitMs: again ? HAND_OVER_WAIT_MS.again : HAND_OVER_WAIT_MS.first }))) return { agentWorking: true };
	const revision = await storedRevision(projectId);
	return revision ? { revision } : {};
};
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export async function GET(req: Request, { params }: { params: Promise<{ slug: string[] }> }) {
	// Left out of the proxy for its uploads (proxy.ts): the proxy's check comes first here.
	const refused = refusedResponse(req);
	if (refused) return refused;
	const { slug } = await params;
	if (slug[0] === "cli" && slug[1] === "render" && slug.length === 2) return renderWorker(req, WORKSPACE);
	if (slug[0] === "cli" && slug.length === 2) return handleCli(req, slug[1], WORKSPACE);
	if (slug[0] === "accounts" && slug.length <= 2) return handleAccounts(req, slug[1], agentFilesRoot());
	// What bopcut needs on this computer and whether it is there (the home page's Setup checklist).
	if (slug[0] === "setup" && slug.length === 1) return handleSetup(req);
	// The file that connects a desktop chat app to this editor.
	if (slug[0] === "extension" && slug.length === 1) return handleExtension(req, WORKSPACE);
	// How a video conversion an import started is getting on (an event stream; see convert-progress), or
	// without `progress` whether FFmpeg is there, asked before a file is sent for conversion.
	if (slug[0] === "video-convert" && slug.length === 1) {
		return new URL(req.url).searchParams.has("progress") ? handleConvertProgress(req) : handleConvertCheck(req);
	}
	// How a section the Add from link dialog asked for is getting on (an event stream, as for a conversion).
	if (slug[0] === "retrieve" && slug.length === 1 && new URL(req.url).searchParams.has("progress")) return handleConvertProgress(req);
	// A project's Brief (what to make, and its sources), for the editor's Brief tab.
	if (slug[0] === "brief" && slug.length === 1) return handleBriefGet(req, WORKSPACE);
	// The agent's footage candidates per goal and the person's choices, for the editor's Candidates tab.
	if (slug[0] === "candidates" && slug.length === 1) return handleCandidatesGet(req, WORKSPACE);
	// The AI app connected over MCP and, for a project, what it did last (the editor's indicator).
	if (slug[0] === "presence" && slug.length === 1) {
		const projectId = new URL(req.url).searchParams.get("projectId") ?? "";
		return Response.json({ ai: mcpPresence(), project: /^[\w-]{1,128}$/.test(projectId) ? projectActivity(projectId) : null }, { headers: { "Cache-Control": "no-store" } });
	}
	// An editor tab's wake-up stream: work for it (drafts, renders, change requests) and its presence.
	if (slug[0] === "wake" && slug.length === 1) return handleWake(req, WORKSPACE);
	// Which tab edits a project (one editor per project).
	if (slug[0] === "editing" && slug.length === 1) return handleEditing(req, { handOver });
	// Whether word timings for takes can be fetched (a speech-to-text service is set up).
	if (slug[0] === "words" && slug.length === 1) return handleWords(req, { workspace: WORKSPACE });
	// The project's glossary (names and spellings for speech-to-text): glossary/<projectId>.txt.
	if (slug[0] === "glossary" && slug.length === 1) return handleGlossaryGet(req, WORKSPACE);
	// Whether Separate voice, Cut out subject, Upscale, Make 3D model and Add a skeleton can run (their commands are set).
	if ((slug[0] === "separate" || slug[0] === "cutout" || slug[0] === "upscale" || slug[0] === "model3d" || slug[0] === "rig" || slug[0] === "denoise" || slug[0] === "remove-area" || slug[0] === "reverse" || slug[0] === "stabilize") && slug.length === 1) return handleToolGet(slug[0]);
	// What a running Cut out character is doing, and the files its hidden browser reads (agent/character-cutout.ts).
	if (slug[0] === "character" && slug.length === 1) return handleCharacterGet(req);
	if (slug[0] === "matte" && slug.length === 2) return matteFileResponse(req, slug[1]);
	// Open in Blender: whether this computer has it, and a model saved there (agent/blender-server.ts).
	if (slug[0] === "blender" && slug.length <= 2) return handleBlender(req, slug[1]);
	// Whether Read aloud can run (BOPENCUT_TTS is set).
	if (slug[0] === "voice" && slug.length === 1) return new URL(req.url).searchParams.has("own") ? handleOwnVoicesGet(req) : handleVoiceGet();
	// A bundle an agent sent, for the hidden browser that imports it (key: its import).
	if (slug[0] === "import" && slug.length === 2) return importedBundleResponse(slug[1]);
	try {
		if (slug[0] === "bundle") return await bundleResponse(WORKSPACE);
		// The project's script for the Script panel: scripts/<projectId>.txt.
		if (slug[0] === "script" && slug.length === 1) return await handleScriptGet(req, WORKSPACE);
		// The bundle not imported yet and the draft no editor answered yet, for the home page.
		// Media of a project with banned spans (asset-facts.json), so a draft can refuse to place them.
		if (slug[0] === "banned" && slug.length === 1) {
			const projectId = new URL(req.url).searchParams.get("projectId") ?? "";
			if (!/^[a-zA-Z0-9_-]{1,128}$/.test(projectId)) return Response.json({ error: "projectId" }, { status: 400 });
			return Response.json(await bannedMediaOf({ workspace: WORKSPACE, projectId }), { headers: { "Cache-Control": "no-store" } });
		}
		if (slug[0] === "inbox") return Response.json(await readInbox(WORKSPACE), { headers: { "Cache-Control": "no-store" } });
		if (slug[0] === "file") {
			return await fileResponse(req, inside(new URL(req.url).searchParams.get("p") ?? ""));
		}
		if (slug[0] === "sfx-file" || slug[0] === "music-file") {
			// Preview of a sound or song in one of the library folders (BOPENCUT_SFX_DIRS / BOPENCUT_MUSIC_DIRS may be outside AGENT_FILES_ROOT).
			const ref = new URL(req.url).searchParams.get("ref") ?? "";
			const file = await libraryPreviewFile(ref, { filesRoot: agentFilesRoot() }, slug[0] === "music-file" ? MUSIC_LIBRARY : undefined);
			if (!file) return Response.json({ error: "Not found" }, { status: 404 });
			return await fileResponse(req, file);
		}
		if (slug[0] === "frames-request") return renderRequest(req, "frames", WORKSPACE);
		if (slug[0] === "export-request") return renderRequest(req, "export", WORKSPACE);
		// Whether the disks have room for an export, asked before its first frame.
		if (slug[0] === "export-room" && slug.length === 1) return await handleExportRoom(req, path.join(WORKSPACE, "exports"));
		if (slug[0] === "changes-request") {
			renderPresence(req);
			try { return json(await fs.readFile(path.join(WORKSPACE, "changes-request.json"))); } catch { return Response.json(null); }
		}
		// The next draft for the project's tab (`?projectId=`), or draft.json as it is.
		if (slug[0] === "draft") return await nextDraftResponse(WORKSPACE, new URL(req.url).searchParams);
	} catch (error) {
		return Response.json({ error: String(error) }, { status: 404 });
	}
	return Response.json({ error: "Not found" }, { status: 404 });
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string[] }> }) {
	const refused = refusedResponse(req);
	if (refused) return refused;
	const { slug } = await params;
	if (foreignOrigin(req)) return Response.json({ error: "Requests must come from the editor itself" }, { status: 403 });
	// **Edit here** of a tab that found its project being edited elsewhere, and the editing tab's answer.
	if (slug[0] === "editing" && slug.length === 1) return handleEditing(req);
	// One editor applies each draft: the person's tab and a hidden editor are separate browsers.
	if (slug[0] === "draft-claim" && slug.length === 1) {
		const body: unknown = await jsonBody(req, 64 * 1024);
		if (body === TOO_LARGE) return tooLargeResponse();
		const { rev, tab, hiddenFor } = (body && typeof body === "object" ? body : {}) as { rev?: unknown; tab?: unknown; hiddenFor?: unknown };
		if (typeof rev !== "string" || !rev || rev.length > 200 || typeof tab !== "string" || !/^[\w-]{1,64}$/.test(tab)) {
			return Response.json({ error: "Pass rev and tab" }, { status: 400 });
		}
		// The hidden editor leaves a draft to the person's tab that has the project open by now.
		const hidden = typeof hiddenFor === "string" ? hiddenFor : undefined;
		const claimed = !(hidden !== undefined && isPersonsTabOpen(hidden)) && claimDraftRev({ rev, tab, hiddenFor: hidden });
		return Response.json({ claimed }, { headers: { "Cache-Control": "no-store" } });
	}
	if (slug[0] === "cli" && slug[1] === "render" && slug.length === 2) {
		return new URL(req.url).searchParams.has("action") ? renderWorker(req, WORKSPACE) : handleCli(req, "render", WORKSPACE);
	}
	if (slug[0] === "cli" && slug.length === 2) return handleCli(req, slug[1], WORKSPACE);
	if (slug[0] === "script" && slug.length === 1) return handleScriptPut(req, WORKSPACE);
	// The person's save from the Brief tab: {goal, sources, base}, merged with the agent's additions since base.
	if (slug[0] === "brief" && slug.length === 1) return handleBriefPost(req, WORKSPACE);
	// The person's pick, rejection or restore of a candidate: {goalId, candidateId, action}.
	if (slug[0] === "candidates" && slug.length === 1) return handleCandidatesPost(req, WORKSPACE);
	// Word timings of a stored take or recording, from the speech-to-text service.
	if (slug[0] === "words" && slug.length === 1) return handleWords(req, { workspace: WORKSPACE });
	// The timeline's sound (WAV) from the Captions panel, for captions made with the service.
	if (slug[0] === "words" && slug[1] === "timeline" && slug.length === 2) return handleTimelineWords(req, { workspace: WORKSPACE });
	if (slug[0] === "glossary" && slug.length === 1) return handleGlossaryPost(req, WORKSPACE);
	// Separate voice, cut out the subject, upscale a clip, make a 3D model of a picture or give a model a skeleton through the tool (agent/tool-route.ts).
	if ((slug[0] === "separate" || slug[0] === "cutout" || slug[0] === "upscale" || slug[0] === "model3d" || slug[0] === "rig" || slug[0] === "denoise" || slug[0] === "remove-area" || slug[0] === "reverse" || slug[0] === "stabilize") && slug.length === 1) return handleToolPost(req, slug[0], { filesRoot: agentFilesRoot() });
	// Held by hand, from a video: how the camera of one of the project's videos moves (agent/held-route.ts).
	if (slug[0] === "held" && slug.length === 1) return handleHeldPost(req, { filesRoot: agentFilesRoot() });
	// Cut out character: an anime character or a VTuber out of a clip, and the answers of the hidden browser that does it.
	if (slug[0] === "character" && slug.length === 1) return handleCharacterPost(req, { filesRoot: agentFilesRoot() });
	if (slug[0] === "matte" && slug.length === 2) return matteReportResponse(req, slug[1]);
	// Line up by sound: which recordings match, and where each one starts.
	if (slug[0] === "line-up" && slug.length === 1) return handleLineUp(req);
	// The beats of a media file's music, for the marks on its clips.
	if (slug[0] === "beats" && slug.length === 1) return handleBeats(req);
	// Open in Blender: a 3D clip's model, its saves from Blender, and the tab's answer.
	if (slug[0] === "blender" && slug.length <= 2) return handleBlender(req, slug[1]);
	// Read aloud: a text clip's words through BOPENCUT_TTS into voice/speech-<hash>.wav.
	if (slug[0] === "voice" && slug.length === 1) return handleVoicePost(req, { filesRoot: agentFilesRoot() });
	// Frames for frames-request.json: each picture, then the answer (agent/frames-server.ts).
	if (slug[0] === "frame") return handleFrameUpload(req, WORKSPACE);
	if (slug[0] === "frames-result") return handleFramesResult(req, WORKSPACE);
	if (slug[0] === "preview-use" && slug.length === 1) return handlePreviewUse(req);
	// Agent exports (see AGENT.md): progress and errors, and the video with its final answer.
	if (slug[0] === "export-result") return handleExportResult(req, WORKSPACE);
	if (slug[0] === "export-file") return handleExportFile(req, WORKSPACE);
	if (slug[0] === "changes-result") {
		// What changed since a snapshot, or for a draft; see AGENT.md.
		const text = await readTextLimited(req, 16 * 1024 * 1024);
		if (text === null) return tooLargeResponse("Changes too large");
		let changes: unknown;
		try {
			changes = JSON.parse(text);
		} catch {
			return Response.json({ error: "Invalid changes" }, { status: 400 });
		}
		await writeAtomic(path.join(WORKSPACE, "changes-result.json"), JSON.stringify(changes, null, 1));
		return Response.json({ ok: true });
	}
	if (slug[0] === "sync") {
		// A whole project: generous, but not without end.
		const text = await readTextLimited(req, 256 * 1024 * 1024).catch(() => "");
		if (text === null) return tooLargeResponse("Project too large");
		if (!(await writeSyncSnapshot(WORKSPACE, text))) return Response.json({ error: "Invalid project" }, { status: 400 });
		return Response.json({ ok: true });
	}
	if (slug[0] === "edits") {
		const lines = await jsonBody(req);
		if (lines === TOO_LARGE) return tooLargeResponse();
		if (!Array.isArray(lines) || !lines.length || lines.some((line) => !isObject(line) || typeof line.projectId !== "string" || !/^[a-zA-Z0-9-]+$/.test(line.projectId) || line.projectId !== lines[0].projectId || line.actor !== "user")) return Response.json({ error: "Invalid log" }, { status: 400 });
		const dir = path.join(WORKSPACE, "edits");
		await fs.mkdir(dir, { recursive: true });
		await fs.appendFile(path.join(dir, `${lines[0].projectId}.jsonl`), lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
		return Response.json({ ok: true });
	}
	if (slug[0] === "selection") {
		// What the user points at right now (selected elements + playhead); see AGENT.md.
		const text = await readTextLimited(req, MAX_SELECTION_BYTES);
		if (text === null) return Response.json({ error: "Selection too large" }, { status: 413 });
		let body: unknown = null;
		try {
			body = JSON.parse(text);
		} catch {
			// handled below
		}
		const selection = parseSelectionPayload(body);
		if (!selection) return Response.json({ error: "Invalid selection" }, { status: 400 });
		await writeAtomic(path.join(WORKSPACE, "selection.json"), JSON.stringify(selection, null, 1));
		return Response.json({ ok: true });
	}
	if (slug[0] === "bundle-imported") return markBundleImported(req, WORKSPACE);
	// That hidden browser's progress and the project it made.
	if (slug[0] === "import" && slug.length === 2) return importReportResponse(req, slug[1]);
	if (slug[0] === "accounts" && slug.length <= 2) return handleAccounts(req, slug[1], agentFilesRoot());
	if (slug[0] === "applied") {
		const body = await jsonBody(req);
		if (body === TOO_LARGE) return tooLargeResponse();
		if (!isObject(body)) return Response.json({ error: "Invalid result" }, { status: 400 });
		// What Reject needs of a draft that staged edits for review is kept with the project, not in the result the agent reads.
		const { staged, ...result } = body;
		await noteAppliedDraft(result, staged);
		// A result that arrives late (posted again after a server restart, or from a project closed while its
		// draft finished) does not replace the one of a later draft; it is kept under its rev.
		await recordDraftResult(WORKSPACE, result);
		// A draft is applied once: move it aside so a project opened later does not apply it again. Only once
		// its result is stored, so a reader never sees the draft gone without its result.
		await putAwayDraft(WORKSPACE, result.rev);
		return Response.json({ ok: true });
	}
	if (slug[0] === "music") {
		// Songs from the music folders, or found or linked online (sound only, via yt-dlp); see AGENT.md.
		const result = await handleMusic(await smallBody(req), { filesRoot: agentFilesRoot(), signal: req.signal });
		return Response.json(result.body, { status: result.status });
	}
	if (slug[0] === "duck") {
		// Volume keyframes that lower a music element while voices speak; see AGENT.md.
		const result = await handleDuck(await smallBody(req), { filesRoot: agentFilesRoot() });
		return Response.json(result.body, { status: result.status });
	}
	if (slug[0] === "sfx") {
		// Sound effects from the library folders, myinstants.com and openverse.org; see AGENT.md.
		const result = await handleSfx(await smallBody(req), { filesRoot: agentFilesRoot(), signal: req.signal });
		return Response.json(result.body, { status: result.status });
	}
	if (slug[0] === "images") {
		// Free images from Wikimedia Commons, with their license and author; see AGENT.md.
		const result = await handleImages(await smallBody(req), { filesRoot: agentFilesRoot(), signal: req.signal });
		return Response.json(result.body, { status: result.status });
	}
	if (slug[0] === "retrieve") {
		// A section of an online video (or one frame of it) into AGENT_FILES_ROOT/retrieved/; see AGENT.md.
		const body = await smallBody(req);
		if (req.headers.get("accept") === RETRIEVE_STREAM) return streamRetrieve(body, { filesRoot: agentFilesRoot(), signal: req.signal });
		const result = await handleRetrieve(body, { filesRoot: agentFilesRoot(), signal: req.signal, progressId: req.headers.get(FETCH_ID_HEADER) });
		return Response.json(result.body, { status: result.status });
	}
	if (slug[0] === "link-transcript" && slug.length === 1) {
		// What is said in an online video or a running stream, to pick a part of it by its words; see AGENT.md.
		const result = await handleLinkTranscript(await smallBody(req), { workspace: WORKSPACE, filesRoot: agentFilesRoot(), signal: req.signal });
		return Response.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
	}
	if (slug[0] === "gif") return handleGif(req);
	// A phone's HEIC photo as a JPEG.
	if (slug[0] === "photo") return handlePhoto(req);
	// A building saved in Minecraft as a 3D model.
	if (slug[0] === "building" && slug.length === 1) return handleBuilding(req);
	// An exported video made into a GIF (see export/gif.ts).
	if (slug[0] === "gif-export") return handleGifExport(req);
	if (slug[0] === "video-convert") return handleVideoConvert(req);
	// The parts of a split recording dropped into the editor, joined into one video.
	if (slug[0] === "video-join") return handleVideoJoin(req);
	return Response.json({ error: "Not found" }, { status: 404 });
}
