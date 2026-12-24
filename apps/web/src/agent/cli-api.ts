import { promises as fs } from "node:fs";
import path from "node:path";
import { projectDir, readJson } from "@/services/storage/server/files";
import { fileInside } from "./inside";
import { isForeignOrigin } from "./origin";
import { readJsonLimited, TOO_LARGE, tooLargeResponse } from "./request-body";
import { isCliRenderRunning, isPresenceSettled, isProjectOpen, startRender } from "./render-server";
import { reserveEditorActivity, reserveReview } from "./review-activity";
import { readSilencePlan, readTranscriptView } from "./transcript-view-server";
import { DEFAULT_SILENCE_OPTIONS, planInRange } from "./silence-plan";
import { readCleanTakesPlan } from "./clean-takes-server";
import { saveTakes, TakeFilesError } from "@/recording/take-files-server";
import { isEditorTarget } from "@/export/editor-targets";
import { getStoredWords } from "@/transcription/stored-words-server";
import { readMusicBeats } from "./music-beats-server";
import { applyTimelineOps, readChanges, readTimeline } from "./mcp-ops";
import { importRequestResponse } from "./bundle-import-server";
import { readAngles } from "./angles-server";
import { listMixes } from "./mixes-server";
import { projectVersions, saveProjectVersion } from "./versions-server";
import { listPacks } from "@/packs/packs";
import { listTemplates } from "@/templates/catalog";
import { listOwnTemplates } from "@/templates/template-files";

type Snapshot = { projectId?: string; notes?: unknown; syncedAt?: string };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

const readInside = async (root: string, ...parts: string[]) => {
	const file = await fileInside(root, ...parts);
	return file ? readJson(file) : null;
};

/** A snapshot that is not valid JSON counts as missing here, so the other snapshot can answer. Links still fail. */
async function readSnapshot(workspace: string, ...parts: string[]): Promise<Snapshot | null> {
	try { return await readInside(workspace, ...parts); }
	catch (error) {
		if (error instanceof SyntaxError) return null;
		throw error;
	}
}

export async function handleCli(req: Request, action: string, workspace: string): Promise<Response> {
	const url = new URL(req.url);
	if (action === "activity" && req.method === "POST" && !isForeignOrigin(req) && req.headers.get("sec-fetch-site") !== "cross-site") {
		return reserveEditorActivity(req.signal);
	}
	if (!["localhost", "127.0.0.1"].includes(url.hostname) || isForeignOrigin(req) || req.headers.get("sec-fetch-site") === "cross-site") {
		return json({ error: "Use the agent CLI on the local editor server." }, 403);
	}
	const requested = url.searchParams.get("projectId");
	if (requested !== null && !/^[a-zA-Z0-9_-]{1,128}$/.test(requested)) {
		return json({ error: "Pass a valid --project-id or open a project in the editor." }, 400);
	}
	// A bundle made a project with no editor tab open (#1158): answers once it is one.
	if (action === "import" && req.method === "POST") {
		return importRequestResponse(req, { filesRoot: path.resolve(process.env.AGENT_FILES_ROOT ?? workspace), workspace });
	}
	if (action === "presence" && req.method === "GET") {
		if (!requested) return json({ error: "Pass a projectId." }, 400);
		const open = isProjectOpen(requested);
		// settled: false just after the server started, while open tabs may still be connecting again.
		return json({ projectId: requested, open, settled: open || isPresenceSettled() });
	}
	// The workspace's packs (#429): read fresh, so a pack dropped in counts at once.
	if (action === "packs" && req.method === "GET") return json(await listPacks({ ...process.env, AGENT_WORKSPACE: workspace }));
	if (action === "templates" && req.method === "GET") {
		try {
			return json(listTemplates(url.searchParams.get("group") ?? undefined, await listOwnTemplates(workspace)));
		} catch (error) {
			return json({ error: error instanceof Error ? error.message : "Could not list the templates." }, 400);
		}
	}
	try {
		if (action === "review" && req.method === "POST") {
			const read = await readJsonLimited(req, 64 * 1024);
			if (read === TOO_LARGE) return tooLargeResponse();
			// Checked field by field below (timeoutMs too, despite its type here).
			const options = read as { file?: unknown; pictures?: unknown; timeoutMs?: number } | null;
			if (!requested || typeof options?.file !== "string" || !options.file || typeof options.pictures !== "boolean" ||
				(options.timeoutMs !== undefined && (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 86400000))) {
				return json({ error: "Use review --project-id ID --file PATH [--pictures none]." }, 400);
			}
			const release = reserveReview(isCliRenderRunning());
			if (!release) return json({ error: "Wait until the recording, export, or other review has finished." }, 409);
			try {
				const { writeReview } = await import("./review-server");
				return json(await writeReview({ projectId: requested, relative: options.file, pictures: options.pictures,
					timeoutMs: options.timeoutMs, workspace, filesRoot: path.resolve(process.env.AGENT_FILES_ROOT ?? workspace), signal: req.signal }));
			} catch (error) {
				return json({ error: error instanceof Error ? error.message : "Could not review the export." }, 400);
			} finally { release(); }
		}
		if (action === "transcript-view" && req.method === "GET") {
			if (!requested) return json({ error: "Pass --project-id for a transcript view." }, 400);
			try {
				const seconds = (key: string) => {
					const value = url.searchParams.get(key);
					return value === null ? undefined : value.trim() ? Number(value) : NaN;
				};
				const result = await readTranscriptView(requested, url.searchParams.get("media"), req.signal,
					{ from: seconds("from"), to: seconds("to"), find: url.searchParams.get("find") ?? undefined, sceneId: url.searchParams.get("sceneId") ?? undefined, sounds: url.searchParams.get("sounds") === "true" });
				return new Response(result, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
			} catch (error) {
				return json({ error: error instanceof Error ? error.message : "Could not read the saved transcript." }, 400);
			}
		}
		if (action === "silence-plan" && req.method === "GET") {
			const usage = "Use silence-plan --project-id ID [--min-gap SECONDS] [--pad SECONDS] [--keep-fillers] [--keep-lead] [--tail] [--ignore-media NAME,...] [--no-audio-check] [--from SECONDS] [--to SECONDS] [--scene-id ID].";
			const number = (key: string, fallback: number, min: number, max: number) => {
				const value = url.searchParams.get(key);
				const parsed = value === null ? fallback : value.trim() ? Number(value) : NaN;
				return parsed >= min && parsed <= max ? parsed : NaN;
			};
			const minGap = number("minGap", DEFAULT_SILENCE_OPTIONS.minGap, 0.05, 10);
			const pad = number("pad", DEFAULT_SILENCE_OPTIONS.pad, 0, 1);
			const ignore = (url.searchParams.get("ignore") ?? "").split(",").map((name) => name.trim()).filter(Boolean);
			const from = number("from", 0, 0, 86_400), to = number("to", Infinity, 0, Infinity);
			if (!requested || !Number.isFinite(minGap) || !Number.isFinite(pad) || ignore.length > 50 || Number.isNaN(from) || Number.isNaN(to) || to <= from) return json({ error: usage }, 400);
			try {
				const plan = await readSilencePlan(requested, {
					minGap, pad, ignoreMedia: ignore,
					fillers: url.searchParams.get("fillers") !== "0",
					lead: url.searchParams.get("lead") !== "0",
					tail: url.searchParams.get("tail") === "1",
				}, req.signal, { audioCheck: url.searchParams.get("audio") !== "0", sceneId: url.searchParams.get("sceneId") ?? undefined });
				return json(url.searchParams.has("from") || url.searchParams.has("to") ? planInRange(plan, from, to) : plan);
			} catch (error) {
				return json({ error: error instanceof Error ? error.message : "Could not plan the silence cuts." }, 400);
			}
		}
		if (action === "words" && req.method === "POST") {
			const read = await readJsonLimited(req, 64 * 1024);
			if (read === TOO_LARGE) return tooLargeResponse();
			const options = (read ?? {}) as { media?: unknown; language?: unknown; again?: unknown };
			if (!requested || typeof options.media !== "string") return json({ error: "Use words --project-id ID --media NAME [--language CODE] [--again]." }, 400);
			try {
				return json(await getStoredWords({ projectId: requested, media: options.media, language: options.language, again: options.again, signal: req.signal }, { workspace }));
			} catch (error) {
				return json({ error: error instanceof Error ? error.message : "Could not get the words." }, 400);
			}
		}
		if (action === "beats" && req.method === "GET") {
			const names = (url.searchParams.get("media") ?? "").split(",").map((name) => name.trim()).filter(Boolean);
			if (!requested || names.length > 6) return json({ error: "Use beats --project-id ID [--media NAME,...] [--scene-id ID] (at most 6 files)." }, 400);
			try {
				return json(await readMusicBeats(requested, names, req.signal, { sceneId: url.searchParams.get("sceneId") ?? undefined }));
			} catch (error) {
				return json({ error: error instanceof Error ? error.message : "Could not read the music's beats." }, 400);
			}
		}
		if (action === "mixes" && req.method === "GET") {
			if (!requested) return json({ error: "Use mixes --project-id ID." }, 400);
			const mixes = await listMixes(requested, req.signal);
			return mixes ? json(mixes) : json({ error: "No such project." }, 404);
		}
		if (action === "angles" && req.method === "GET") {
			if (!requested) return json({ error: "Use angles --project-id ID." }, 400);
			const angles = await readAngles(requested);
			return angles ? json(angles) : json({ error: "No such project." }, 404);
		}
		if (action === "versions" && (req.method === "GET" || req.method === "POST")) {
			if (!requested) return json({ error: "Use versions --project-id ID [--save NAME]." }, 400);
			const body = req.method === "POST" ? await readJsonLimited(req, 16 * 1024) : null;
			if (body === TOO_LARGE) return tooLargeResponse();
			const answer = req.method === "POST"
				? await saveProjectVersion(requested, (body as { name?: unknown } | null)?.name)
				: await projectVersions(requested);
			return answer ? json(answer) : json({ error: "No such project." }, 404);
		}
		// The timeline's small ops, as MCP read_timeline, apply_ops and read_changes (see mcp-ops.ts).
		if (action === "read-timeline" || action === "read-changes" || action === "apply-ops") {
			if (!requested) return json({ error: `Pass --project-id for ${action}.` }, 400);
			// The ops, up to 16 MB (an agent's many): {} when they are not a JSON object, so the op says so.
			const ops = action === "apply-ops" && req.method === "POST" ? await readJsonLimited(req, 16 * 1024 * 1024) : null;
			if (ops === TOO_LARGE) return tooLargeResponse("The ops are larger than 16 MB: send them in parts.");
			const list = (key: string) => {
				const value = url.searchParams.get(key);
				return value === null ? undefined : value.split(",").map((id) => id.trim()).filter(Boolean);
			};
			const answer = action === "read-timeline" && req.method === "GET"
				? await readTimeline({ sceneId: url.searchParams.get("sceneId") ?? undefined, trackIds: list("trackIds"), elementIds: list("elementIds") }, requested)
				: action === "read-changes" && req.method === "GET"
				? await readChanges({ after: Number(url.searchParams.get("after") ?? NaN) }, requested)
				: action === "apply-ops" && req.method === "POST"
				? await applyTimelineOps(ops && typeof ops === "object" ? ops as Record<string, unknown> : {}, requested)
				: null;
			if (!answer) return json({ error: `Use ${action === "apply-ops" ? "POST" : "GET"} for ${action}.` }, 405);
			return json(answer.value, answer.isError ? 400 : 200);
		}
		if (action === "save-takes" && req.method === "POST") {
			if (!requested) return json({ error: "Use save-takes --project-id ID." }, 400);
			try {
				return json(await saveTakes({ workspace, projectId: requested }));
			} catch (error) {
				if (error instanceof TakeFilesError) return json({ error: error.message }, error.status);
				throw error;
			}
		}
		if (action === "editor-timeline" && req.method === "POST") {
			const body = await readJsonLimited(req, 10_000).catch(() => null) as { target?: unknown; sceneId?: unknown } | null | typeof TOO_LARGE;
			const { target, sceneId } = body && typeof body === "object" ? body as { target?: unknown; sceneId?: unknown } : {};
			if (!requested || !isEditorTarget(target) || (sceneId !== undefined && typeof sceneId !== "string")) {
				return json({ error: "Use editor-timeline --project-id ID --for premiere|resolve [--scene-id ID]." }, 400);
			}
			try {
				const { saveEditorTimeline } = await import("./editor-timeline-server");
				return json(await saveEditorTimeline({ workspace, projectId: requested, sceneId, target, signal: req.signal }));
			} catch (error) {
				return json({ error: error instanceof Error ? error.message : "Could not write the timeline." }, 400);
			}
		}
		if (action === "clean-takes" && req.method === "GET") {
			const usage = "Use clean-takes --project-id ID [--gap SECONDS] [--track NAME] [--media NAME,...] [--take LINE=N,...] [--no-captions] [--loudness LUFS|off] [--breath keep|cut] [--verify] [--no-notes].";
			const gapText = url.searchParams.get("gap");
			const gap = gapText === null ? undefined : gapText.trim() ? Number(gapText) : NaN;
			const track = url.searchParams.get("track") ?? undefined;
			const media = (url.searchParams.get("media") ?? "").split(",").map((name) => name.trim()).filter(Boolean);
			// A loudness target in LUFS, or off to keep the takes' own levels.
			const loudnessText = url.searchParams.get("loudness");
			const loudness = loudnessText === null ? undefined : loudnessText.trim() === "off" ? null : loudnessText.trim() ? Number(loudnessText) : NaN;
			// keep: each line starts with the breath before it; cut (the default): just before its first word.
			const breath = url.searchParams.get("breath") ?? undefined;
			// Another reading for some lines: LINE=N pairs (N counted from 1 in time order).
			const takePairs = (url.searchParams.get("take") ?? "").split(",").map((pair) => pair.trim()).filter(Boolean);
			const takeMatches = takePairs.map((pair) => /^([^=\s]{1,40})=([1-9]\d{0,2})$/.exec(pair));
			const takes = Object.fromEntries(takeMatches.flatMap((match) => match ? [[match[1], Number(match[2])]] : []));
			if (!requested || (gap !== undefined && !(gap >= 0 && gap <= 10)) || (track !== undefined && (!track.trim() || track.length > 80)) || media.length > 50 ||
				takePairs.length > 200 || takeMatches.some((match) => !match) || Object.keys(takes).length !== takePairs.length ||
				(typeof loudness === "number" && !(loudness >= -40 && loudness <= -5)) || (breath !== undefined && breath !== "keep" && breath !== "cut")) {
				return json({ error: usage }, 400);
			}
			try {
				return json(await readCleanTakesPlan(requested, workspace, {
					...(gap !== undefined && { gap }), ...(track && { track: track.trim() }), ...(media.length && { media }),
					...(takePairs.length && { takes }),
					noCaptions: url.searchParams.get("captions") === "0",
					...(loudness !== undefined && { loudness }),
					...(breath === "keep" && { breath }),
					verify: url.searchParams.get("verify") === "1",
					noNotes: url.searchParams.get("notes") === "0",
				}, req.signal));
			} catch (error) {
				return json({ error: error instanceof Error ? error.message : "Could not plan the clean takes." }, 400);
			}
		}
		if (action === "narration-plan" && req.method === "GET") {
			const clipId = url.searchParams.get("clip") ?? "", mediaId = url.searchParams.get("newMedia") ?? "";
			const timeoutMs = Number(url.searchParams.get("timeoutMs") ?? 30_000);
			const readTime = (key: string, defaultValue: number) => {
				const value = url.searchParams.get(key);
				return value === null ? defaultValue : value.trim() && Number.isFinite(Number(value)) ? Number(value) : NaN;
			};
			const from = readTime("from", 0), to = readTime("to", Infinity);
			if (!(from >= 0 && to > from)) return json({ error: "Use nonnegative root seconds and an end after the start for --from and --to." }, 400);
			if (!requested || !/^[\w-]{1,128}$/.test(clipId) || !/^[\w-]{1,128}$/.test(mediaId) ||
				!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 86_400_000) {
				return json({ error: "Use narration-plan --project-id ID --clip CLIP_ID --new-media MEDIA_ID [--json]." }, 400);
			}
			try {
				const { readNarrationPlan, formatNarrationPlan } = await import("./narration-plan-server");
				const signal = AbortSignal.any([req.signal, AbortSignal.timeout(timeoutMs)]);
				const plan = await readNarrationPlan({ projectId: requested, clipId, mediaId, timeoutMs, signal,
					from, to, includeUnchanged: url.searchParams.get("all") === "1" });
				return url.searchParams.get("format") === "json" ? json(plan) : new Response(formatNarrationPlan(plan),
					{ headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
			} catch (error) {
				return json({ error: error instanceof Error ? error.message : "Could not plan narration replacement." }, 400);
			}
		}
		if (action === "selection") {
			// A selection file cut short or not an object counts as no selection, like a missing one.
			const read: unknown = await readSnapshot(workspace, "selection.json");
			const selected = read && typeof read === "object" && !Array.isArray(read) ? read as Snapshot : null;
			return json({ selection: !requested || requested === selected?.projectId ? selected : null });
		}
		if (action === "render" && req.method === "POST") {
			return startRender(req, workspace, async () => {
				const projectId = requested ?? (await readSnapshot(workspace, "project.json"))?.projectId;
				if (!projectId || !/^[a-zA-Z0-9_-]{1,128}$/.test(projectId)) throw new Error("No project has synced yet. Pass --project-id or open the project in the editor.");
				await fs.access(path.join(projectDir(projectId), "project.json")).catch(() => {
					throw new Error("Project was not found on disk. Pass a valid --project-id.");
				});
				return projectId;
			});
		}
		if (action === "status" || action === "notes") {
			// A plain request answers from the last synced snapshot. A chosen project reads its own snapshot
			// first and falls back to the last synced one when that is the same project.
			const latest: Snapshot | null = requested ? null : await readSnapshot(workspace, "project.json");
			const projectId = requested ?? latest?.projectId;
			if (!projectId || !/^[a-zA-Z0-9_-]{1,128}$/.test(projectId)) {
				return json({ error: "No project has synced yet. Open a project in the editor, or pass --project-id, and retry." }, 404);
			}
			try { await fs.access(path.join(projectDir(projectId), "project.json")); }
			catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
				return json({ error: "Project was not found on disk. Open it in the editor or pass a valid --project-id." }, 404);
			}
			let snapshot = latest;
			if (requested) {
				const own = await readSnapshot(workspace, "sync", projectId.replaceAll("_", "") + ".json");
				const found = own?.projectId === projectId ? own : await readSnapshot(workspace, "project.json");
				snapshot = found?.projectId === projectId ? found : null;
			}
			return json(action === "status"
				? { projectId, snapshot }
				: { projectId, notes: snapshot?.notes ?? [], syncedAt: snapshot?.syncedAt ?? null });
		}
	} catch {
		return json({ error: "Could not read editor data. Check that the workspace files are readable and retry." }, 500);
	}
	return json({ error: "Use status, selection, or notes." }, 404);
}
