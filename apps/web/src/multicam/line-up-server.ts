// Lines a project's recordings of the same moment up by their sound (#1816): the editor's "Line up by sound",
// and `bun run agent line-up` and MCP line_up_recordings. Server only; nothing is moved here.
import { fileInside } from "@/agent/inside";
import { readReviewableProject } from "@/agent/transcript-view-server";
import { type Lined, lineUpAll } from "./line-up";
import { ffmpegPrint, MAX_PRINT_SECONDS, type ReadPrint, soundPrintOf } from "./sound-print-server";

/** At most this many recordings per request. */
export const MAX_RECORDINGS = 12;

export type LinedRecording = {
	media: { id: string; name: string };
	/** How long its sound is. */
	duration: number;
	/** Where it starts, in seconds from the start of the first; negative when it started earlier, null when it lines up with none. */
	at: number | null;
	/** The recording it was lined up with, when that is not the first. */
	via?: string;
	/** Seconds they have in common. */
	overlap?: number;
	/** Seconds it gets ahead over the part they have in common: more than a frame shows. */
	drift?: number;
	/** 0 to 1: how many of the places compared agree. */
	agreement?: number;
	note?: string;
};

const r4 = (value: number) => Math.round(value * 10000) / 10000;

/** Where each named recording (names or IDs) starts next to the first one. */
export async function readLineUp(projectId: string, names: readonly string[], signal: AbortSignal,
	{ read = ffmpegPrint() }: { read?: ReadPrint } = {}): Promise<{ recordings: LinedRecording[] }> {
	const { media, dir } = await readReviewableProject(projectId, signal, { timeline: false });
	const audible = media.filter((asset) => asset.hasAudio !== false && (asset.type === "video" || asset.type === "audio"));
	const picked = [...new Map(names.map((name) => {
		const asset = audible.find(({ id }) => id === name) ?? audible.find((one) => one.name === name)
			?? audible.find((one) => one.name.toLowerCase() === name.toLowerCase());
		if (!asset) throw new Error(`No recording with sound is called ${name}.`);
		return [asset.id, asset] as const;
	})).values()];
	if (picked.length < 2) throw new Error("Name at least two recordings to line up.");
	if (picked.length > MAX_RECORDINGS) throw new Error(`Name at most ${MAX_RECORDINGS} recordings.`);
	const prints = await Promise.all(picked.map(async (asset) => {
		const file = asset.diskFile && /^[\w-]+\.[a-z0-9]{1,10}$/.test(asset.diskFile) && asset.diskFile.startsWith(`${asset.id}.`)
			? await fileInside(dir, "media", asset.diskFile) : null;
		if (!file) throw new Error(`The file of ${asset.name} is not stored with the project.`);
		return soundPrintOf(file, asset.audioTrack, read, signal);
	}));
	signal.throwIfAborted();
	const lined = lineUpAll(prints);
	return { recordings: picked.map((asset, index) => {
		const base = { media: { id: asset.id, name: asset.name }, duration: r4(prints[index].seconds) };
		const note = prints[index].seconds >= MAX_PRINT_SECONDS - 1 ? { note: "Only the first 4 hours were read." } : {};
		if (index === 0) return { ...base, at: 0, ...note };
		const place: Lined | null = lined[index];
		if (!place) return { ...base, at: null, note: "Its sound does not match the others clearly." };
		return {
			...base, at: r4(place.at), ...(place.with !== 0 && { via: picked[place.with].name }),
			overlap: r4(place.found.overlap), drift: r4(place.found.drift), agreement: Math.round(place.found.agreement * 100) / 100, ...note,
		};
	}) };
}
