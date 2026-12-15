// Free sound effects and music from Openverse (openverse.org), with no account or key. Only results whose
// licence allows a monetised, edited video are kept: CC0, the public domain mark, CC BY and CC BY-SA (not
// NC or ND). Each keeps its creator, its licence and the line to credit it with. Without a key Openverse
// answers 100 requests a minute and 1000 a day from one address. Node only: used by the sfx and music servers.
import { promises as fs } from "node:fs";
import path from "node:path";
import { RetrievalError } from "@/retrieval/server";
import { cacheTargets, checkCancelled, publishMedia, reusePublished, withScratch } from "@/retrieval/jobs";
import { fetchPublic, readCapped } from "@/retrieval/net";
import { readSoundCredit, type SoundCredit } from "./sound-credit";

export const OPENVERSE_AUDIO = "https://api.openverse.org/v1/audio/";
const USER_AGENT = "bopcut";
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;
/** Without a key, Openverse gives at most 20 results a page. */
const MAX_PAGE = 20;
/** Licences that allow a monetised, edited video. */
export const OPENVERSE_LICENSES = ["cc0", "pdm", "by", "by-sa"] as const;
type OpenverseLicense = (typeof OPENVERSE_LICENSES)[number];
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Openverse's file types, as the extensions the library reads. */
const EXTENSIONS: Record<string, string> = { mp3: ".mp3", mp32: ".mp3", mpeg: ".mp3", wav: ".wav", x_wav: ".wav", ogg: ".ogg", oga: ".oga", opus: ".opus", flac: ".flac", m4a: ".m4a", aac: ".aac" };
const CONTENT_TYPES: Record<string, string> = { "audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/wave": ".wav", "audio/ogg": ".ogg", "audio/opus": ".opus", "audio/flac": ".flac", "audio/x-flac": ".flac", "audio/mp4": ".m4a", "audio/aac": ".aac" };

export const OPENVERSE_BUSY = "Openverse is busy (too many searches from this computer); try again in a minute";

/** Sound effects, or songs (Openverse's music category). */
export type OpenverseKind = "sfx" | "music";

/** One Openverse result: `ref` (its Openverse id) gets it. */
export type OpenverseSound = {
	ref: string;
	name: string;
	tags: string[];
	/** Seconds, when known. */
	duration?: number;
	previewUrl: string;
	pageUrl: string;
	credit: SoundCredit;
};

export type OpenverseDeps = { fetchImpl?: typeof fetch; env?: Record<string, string | undefined>; signal?: AbortSignal };

const isAllowed = (license: string): license is OpenverseLicense => (OPENVERSE_LICENSES as readonly string[]).includes(license);
const isHttp = (value: unknown): value is string => typeof value === "string" && /^https?:\/\/[^\s]+$/i.test(value);
const text = (value: unknown, max = 200) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** "CC BY 4.0", "CC BY-SA 3.0", "CC0 1.0" or "Public Domain Mark 1.0". */
export function licenseName(license: OpenverseLicense, version?: string): string {
	const name = license === "cc0" ? "CC0" : license === "pdm" ? "Public Domain Mark" : `CC ${license.toUpperCase()}`;
	return version ? `${name} ${version}` : name;
}

/** Kinds of recording that are not sound effects. */
const NOT_EFFECTS = new Set(["music", "podcast", "audiobook", "news"]);

/**
 * A result as the lists show it, or null when it does not belong: a licence that is not allowed, a
 * mature result, no file, or (for `kind`) a song among sound effects or a sound among songs.
 */
export function parseOpenverseSound(raw: unknown, kind?: OpenverseKind): OpenverseSound | null {
	if (!raw || typeof raw !== "object") return null;
	const result = raw as Record<string, unknown>;
	const license = typeof result.license === "string" ? result.license.toLowerCase() : "";
	if (!isAllowed(license) || result.mature === true) return null;
	if (typeof result.id !== "string" || !ID.test(result.id) || !isHttp(result.url)) return null;
	const category = typeof result.category === "string" ? result.category : null;
	if (kind === "sfx" && category && NOT_EFFECTS.has(category)) return null;
	if (kind === "music" && category !== "music") return null;
	const name = text(result.title, 120) || "sound";
	const creator = text(result.creator, 120) || undefined;
	const version = text(result.license_version, 10) || undefined;
	const pageUrl = isHttp(result.foreign_landing_url) ? result.foreign_landing_url : `https://openverse.org/audio/${result.id}`;
	const licenseUrl = isHttp(result.license_url) ? result.license_url : undefined;
	const shortLicense = licenseName(license, version);
	const tags = (Array.isArray(result.tags) ? result.tags : [])
		.map((tag) => text((tag as { name?: unknown } | null)?.name, 40))
		.filter(Boolean)
		.slice(0, 6);
	const duration = typeof result.duration === "number" && result.duration > 0 ? result.duration / 1000 : undefined;
	return {
		ref: result.id,
		name,
		tags,
		...(duration && { duration }),
		previewUrl: result.url,
		pageUrl,
		credit: {
			license: shortLicense,
			...(licenseUrl && { licenseUrl }),
			...(creator && { creator }),
			attributionRequired: license === "by" || license === "by-sa",
			shareAlike: license === "by-sa",
			credit: text(result.attribution, 600) || `"${name}"${creator ? ` by ${creator}` : ""}, ${shortLicense}${licenseUrl ? ` (${licenseUrl})` : ""}, ${pageUrl}`,
		},
	};
}

/** The search: allowed licences only, no mature results, and songs only for music. */
export function openverseSearchUrl(query: string, kind: OpenverseKind, limit: number): string {
	const params = new URLSearchParams({
		q: query.trim(),
		license: OPENVERSE_LICENSES.join(","),
		page_size: String(Math.min(MAX_PAGE, Math.max(1, Math.round(limit)))),
		mature: "false",
	});
	if (kind === "music") params.set("category", "music");
	return `${OPENVERSE_AUDIO}?${params.toString()}`;
}

async function readAnswer(url: string, deps: OpenverseDeps, what: string): Promise<unknown> {
	const res = await fetchPublic(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, fetchImpl: deps.fetchImpl, env: deps.env, timeoutMs: 20_000, signal: deps.signal });
	if (!res.ok) {
		await res.body?.cancel();
		if (res.status === 429) throw new RetrievalError(OPENVERSE_BUSY);
		throw new RetrievalError(`Openverse ${what} failed (${res.status})`);
	}
	try {
		return JSON.parse((await readCapped(res, MAX_ANSWER_BYTES)).toString("utf8"));
	} catch (error) {
		if (error instanceof RetrievalError) throw error;
		throw new RetrievalError(`Openverse ${what} gave an unreadable answer`);
	}
}

/**
 * Up to `limit` sounds that pass the checks and `keep`. A whole page is always asked for, so a first hit that is
 * left out (music when looking for effects, a song that is too long) does not leave `find` with nothing.
 */
export async function searchOpenverse(query: string, kind: OpenverseKind, deps: OpenverseDeps, limit = MAX_PAGE, keep: (sound: OpenverseSound) => boolean = () => true): Promise<OpenverseSound[]> {
	if (!query.trim()) return [];
	const answer = (await readAnswer(openverseSearchUrl(query, kind, MAX_PAGE), deps, "search")) as { results?: unknown };
	return (Array.isArray(answer?.results) ? answer.results : [])
		.map((result) => parseOpenverseSound(result, kind))
		.filter((sound): sound is OpenverseSound => sound !== null && keep(sound))
		.slice(0, limit);
}

/** A sound saved from Openverse under AGENT_FILES_ROOT. */
export type OpenverseFile = { path: string; name: string; pageUrl: string; credit: SoundCredit; cached: boolean };

export type OpenverseSave = OpenverseDeps & {
	filesRoot: string;
	/** Where saved sounds go, under the files root. */
	dir: string;
	maxBytes: number;
	/** Turns the download into the file that is kept (normalized, for example); returns its path. */
	finish: (download: string, scratch: string, signal: AbortSignal) => Promise<string>;
	/** Longer sounds are refused (songs keep to BOPENCUT_MUSIC_MAX_SECONDS, as in the search). */
	maxSeconds?: number;
};

async function exists(file: string) {
	try {
		await fs.access(file);
		return true;
	} catch {
		return false;
	}
}

const toPosix = (rel: string) => rel.split(path.sep).join("/");

/**
 * Saves one Openverse sound by its id (once: later calls find it saved). Its record is read again from
 * Openverse, so the file, licence and credit are Openverse's own, never the caller's.
 */
export async function getOpenverse(ref: string, save: OpenverseSave): Promise<OpenverseFile> {
	checkCancelled(save.signal, "sound lookup");
	if (!ID.test(ref)) throw new RetrievalError("invalid Openverse reference");
	const id = ref.toLowerCase();
	const { meta, sidecars } = await cacheTargets(path.join(save.dir, id + ".json"));
	const lookup = async (): Promise<OpenverseFile | undefined> => {
		for (const sidecar of sidecars) {
			try {
				const saved = JSON.parse(await fs.readFile(sidecar, "utf8")) as { name?: unknown; pageUrl?: unknown; credit?: unknown; file?: unknown };
				const credit = readSoundCredit(saved.credit);
				const file = typeof saved.file === "string" ? path.join(path.dirname(sidecar), path.basename(saved.file)) : "";
				if (!credit || !file || !(await exists(file))) continue;
				return { path: toPosix(path.relative(save.filesRoot, file)), name: text(saved.name, 120) || "sound", pageUrl: isHttp(saved.pageUrl) ? saved.pageUrl : `https://openverse.org/audio/${id}`, credit, cached: true };
			} catch {
				// Missing or unreadable sidecar.
			}
		}
	};
	const cached = await lookup();
	checkCancelled(save.signal, "sound lookup");
	if (cached) return cached;
	const record = await readAnswer(`${OPENVERSE_AUDIO}${id}/`, save, "lookup");
	const sound = parseOpenverseSound(record);
	if (!sound) throw new RetrievalError("this Openverse sound's licence does not allow commercial use and changes, or it has no file");
	if (save.maxSeconds !== undefined && sound.duration && sound.duration > save.maxSeconds) {
		throw new RetrievalError(`this Openverse sound is longer than ${save.maxSeconds} s`);
	}
	const filetype = typeof (record as { filetype?: unknown }).filetype === "string" ? ((record as { filetype: string }).filetype).toLowerCase() : "";
	return withScratch(save.dir, save.signal, async (scratch, signal) => {
		const res = await fetchPublic(sound.previewUrl, { headers: { "User-Agent": USER_AGENT }, fetchImpl: save.fetchImpl, env: save.env, timeoutMs: 60_000, signal });
		if (!res.ok) {
			await res.body?.cancel();
			throw new RetrievalError(`Openverse download failed (${res.status})`);
		}
		const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
		const ext = (Object.hasOwn(EXTENSIONS, filetype) ? EXTENSIONS[filetype] : undefined) ?? (Object.hasOwn(CONTENT_TYPES, type) ? CONTENT_TYPES[type] : undefined);
		if (!ext) throw new RetrievalError("Openverse gave a file that is not a known audio type");
		const bytes = await readCapped(res, save.maxBytes);
		if (bytes.length === 0) throw new RetrievalError("Openverse gave an empty file");
		const download = path.join(scratch, "download" + ext);
		await fs.writeFile(download, bytes, { signal });
		const kept = await save.finish(download, scratch, signal);
		const file = path.join(path.dirname(meta), id + path.extname(kept).toLowerCase());
		const value = { name: sound.name, pageUrl: sound.pageUrl, credit: sound.credit, file: path.basename(file), openverseId: id, soundUrl: sound.previewUrl, fetchedAt: new Date().toISOString() };
		if (!(await publishMedia(kept, file, signal, { file: meta, value }))) return reusePublished(lookup);
		return { path: toPosix(path.relative(save.filesRoot, file)), name: sound.name, pageUrl: sound.pageUrl, credit: sound.credit, cached: false };
	});
}
