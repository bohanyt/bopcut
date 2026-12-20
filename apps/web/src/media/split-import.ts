// Files dropped, chosen or pasted together that look like one recording split into parts (#1605): the person is asked
// before anything is imported or converted, and the parts they join come in as one video.
import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { ImportedFile } from "@/services/storage/types";
import { markJoined } from "./imported-file";
import { getMediaTypeFromFile } from "./media-utils";
import { CONVERSION_CANCELLED, canConvert, isFfmpegSetupProblem, joinOnServer, setupAction } from "./processing";
import { probeFileForSplit } from "./split-probe";
import { askSplitQuestion, describeRecording, type SplitChoice, type SplitQuestion, worthAsking } from "./split-question";
import { detectSplitRecordingGroups, type SplitGroup, type SplitProbe } from "./split-recording";
import { MAX_JOIN_PARTS } from "./split-upload";

/** Files read at once. */
const PROBES_AT_ONCE = 6;
/** Reading the files says so only when it takes longer than this. */
const SAY_AFTER_MS = 600;

/** What tells a join of these files from others: the same files dropped again are not joined again. */
export function joinedIdentity(files: readonly File[]): ImportedFile {
	return {
		name: `${files[0].name} + ${files.length - 1}`, size: files.reduce((total, file) => total + file.size, 0),
		lastModified: Math.max(...files.map((file) => file.lastModified)),
	};
}

/** What a recording is called: its first part's name, without the number a system adds to a second file of one name. */
export function recordingName(first: string): string {
	return first.replace(/\.[^./\\]+$/, "").replace(/\s*\(\d+\)$/, "").trim() || first;
}

async function probeAll(files: readonly File[], signal: AbortSignal, probe: typeof probeFileForSplit): Promise<SplitProbe[]> {
	const probes: SplitProbe[] = new Array(files.length);
	let next = 0;
	await Promise.all(Array.from({ length: Math.min(PROBES_AT_ONCE, files.length) }, async () => {
		while (next < files.length) {
			const index = next++;
			probes[index] = await probe(files[index], signal);
		}
	}));
	return probes;
}

/** Each file once, the parts of a group together in the order they were recorded, where its first one stood. */
function inTimeOrder(files: readonly File[], groups: readonly File[][]): File[] {
	const groupOf = new Map(groups.flatMap((group) => group.map((file) => [file, group] as const)));
	const placed = new Set<File[]>();
	return files.flatMap((file) => {
		const group = groupOf.get(file);
		if (!group) return [file];
		if (placed.has(group)) return [];
		placed.add(group);
		return group;
	});
}

export type SplitImportTools = {
	probe: typeof probeFileForSplit;
	canConvert: (signal: AbortSignal) => Promise<boolean>;
	ask: (question: SplitQuestion, signal: AbortSignal) => Promise<SplitChoice | null>;
	join: typeof joinOnServer;
};
const TOOLS: SplitImportTools = { probe: probeFileForSplit, canConvert, ask: askSplitQuestion, join: joinOnServer };

/**
 * `files` as they are to be imported. Parts of one recording are joined into one file when the person chooses that,
 * else they come in time order; the rest is as it was. A recording joined before is answered with the file in Media
 * (`inMedia` finds it). Null when the person called the import off.
 */
export async function joinSplitFiles({ files, signal: session, inMedia, tools = TOOLS }: {
	files: File[];
	signal: AbortSignal;
	inMedia: (file: Pick<File, "name" | "size" | "lastModified">) => File | undefined;
	tools?: SplitImportTools;
}): Promise<File[] | null> {
	const videos = files.filter((file) => getMediaTypeFromFile({ file }) === "video");
	if (videos.length < 2 || videos.every(inMedia)) return files;
	const t = getBrowserTranslator();
	const cancel = new AbortController();
	const signal = AbortSignal.any([session, cancel.signal]);
	const called = () => {
		if (!session.aborted) toast.info(t("media.importCancelled"));
		return null;
	};
	let reading: string | number | undefined;
	const say = setTimeout(() => {
		reading = toast.loading(t("split.reading", { count: videos.length }), { action: { label: t("common.cancel"), onClick: () => cancel.abort() } });
	}, SAY_AFTER_MS);
	let groups: { group: SplitGroup; files: File[]; playable: boolean }[];
	let probes: SplitProbe[];
	try {
		probes = await probeAll(videos, signal, tools.probe);
		// Parts that are all in Media already were imported on their own before: that was the answer.
		const found = detectSplitRecordingGroups(probes).groups.filter((group) =>
			group.parts.length <= MAX_JOIN_PARTS && !group.parts.every(({ index }) => inMedia(videos[index])) && worthAsking(group, probes));
		if (!found.length || !(await tools.canConvert(signal))) return files;
		groups = found.map((group) => ({
			group, files: group.parts.map(({ index }) => videos[index]), playable: group.parts.every(({ index }) => probes[index].playable === true),
		}));
	} catch (error) {
		if (signal.aborted) return called();
		// Only the question is lost: the files come in one by one, as they did before.
		console.warn("Could not look for split recordings:", error);
		return files;
	} finally {
		clearTimeout(say);
		if (reading !== undefined) toast.dismiss(reading);
	}

	// The same parts again: the join made of them is already in Media.
	const made = new Map<File[], File | null>();
	for (const { files: parts } of groups) {
		const before = inMedia(joinedIdentity(parts));
		if (before) made.set(parts, before);
	}
	const open = groups.filter(({ files: parts }) => !made.has(parts));
	if (open.length) {
		const recordings = open.map(({ group, playable }) => describeRecording(group, probes, playable));
		const choice = await tools.ask({ recordings, others: files.length - groups.reduce((count, { files: parts }) => count + parts.length, 0) }, signal);
		if (!choice) return called();
		if (choice !== "separate") {
			for (const [index, { group, files: parts, playable }] of open.entries()) {
				if (session.aborted) return null;
				made.set(parts, await joinParts({ group, parts, playable, probes, realTime: choice === "real-time" && recordings[index].canKeepTime, signal: session, join: tools.join }));
			}
		}
	}
	return inTimeOrder(files, groups.map(({ files: parts }) => parts)).flatMap((file) => {
		const parts = [...made.keys()].find((group) => group.includes(file));
		if (!parts) return [file];
		const joined = made.get(parts);
		return joined && file === parts[0] ? [joined] : [];
	});
}

/** One recording joined; null when it failed (said in a toast) or the person stopped it. */
async function joinParts({ group, parts, playable, probes, realTime, signal, join }: {
	group: SplitGroup; parts: File[]; playable: boolean; probes: SplitProbe[]; realTime: boolean; signal: AbortSignal; join: typeof joinOnServer;
}): Promise<File | null> {
	const t = getBrowserTranslator();
	const label = recordingName(parts[0].name);
	try {
		const joined = await join({
			name: `${label} ${t("split.joinedSuffix")}`, label, files: parts, signal,
			manifest: {
				parts: group.parts.map(({ index, start }, at) => ({ size: parts[at].size, start, duration: probes[index].duration! })),
				fps: probes[group.parts[0].index].fps!, realTime, playable,
			},
		});
		markJoined(joined, joinedIdentity(parts));
		return joined;
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		if (signal.aborted || reason === CONVERSION_CANCELLED) return null;
		toast.error(t("split.failed", { name: label }), { description: localizeErrorDetail(reason, t), ...(isFfmpegSetupProblem(reason) && { action: setupAction() }) });
		return null;
	}
}
