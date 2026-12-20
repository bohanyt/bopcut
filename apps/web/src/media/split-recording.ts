// Files that are one recording split into parts (#1605): a recorder that starts a new file every few minutes
// or at a size limit, or one restarted after a dropped connection (NDI). Found from metadata only, before
// anything is imported or converted: the parts share one format, and each starts where the one before it
// ended, or after a short gap. Pure, so it runs anywhere: the probes come from split-probe, which reads the start
// timecode and the creation time from a QuickTime index too (quicktime-times).

/** What is read of one file, without decoding it. */
export type SplitProbe = {
	name: string;
	/** False when the file could not be read far enough (no video, an index not written yet): it is left out. */
	readable: boolean;
	codec?: string | null;
	width?: number;
	height?: number;
	/** Frames per second. */
	fps?: number;
	/** Whether the codec can carry transparency. */
	alpha?: boolean;
	/** Whether the browser decodes the picture as it is. */
	playable?: boolean;
	/** The sound's layout; null when the file has none. */
	audio?: { channels: number; sampleRate: number } | null;
	/** Seconds. */
	duration?: number;
	/** The start timecode as the file writes it ("01:02:03:04"; ";" before the frames for drop-frame). */
	timecode?: string | null;
	/** When the recording started (ms since 1970): the file's creation time or date tag. */
	createdAt?: number | null;
	/** When the file was last written (ms since 1970): about when its recording ended. */
	lastModified?: number | null;
};

/** What put a group's parts in order: the start timecode (strongest), the creation time, or only when each file was last written. */
export type SplitTiming = "timecode" | "created" | "modified";

export type SplitPart = {
	/** The file's index in the probes. */
	index: number;
	/** Seconds from the recording's start. */
	start: number;
	/** Seconds of nothing before it: 0 when it follows the part before at once. */
	gapBefore: number;
};

export type SplitGroup = {
	/** In time order. */
	parts: SplitPart[];
	/** Seconds from the first part's start to the last one's end, gaps included. */
	duration: number;
	timing: SplitTiming;
	/** Ordered by the last-written times alone: a guess, so it is imported separately unless the person joins it. */
	uncertain: boolean;
};

export type SplitDetection = {
	/** Recordings of two or more parts, by their first part's name. */
	groups: SplitGroup[];
	/** Readable files in no group, by index. */
	separate: number[];
	/** Files that could not be read, by index. */
	unreadable: number[];
};

export type SplitOptions = {
	/** Seconds: a longer gap between two files starts another recording. */
	maxGap?: number;
};

export const DEFAULT_MAX_GAP_SECONDS = 60;
/** How far a time read from a creation date or a last-written time may be off, in seconds. */
const SLACK: Record<Exclude<SplitTiming, "timecode">, number> = { created: 3, modified: 5 };
/** Frame rates closer than this are one format (29.97 and 30 are; 25 and 30 are not). */
const FPS_SLACK = 0.5;
const DAY = 86_400;

/**
 * Seconds since midnight of a start timecode at `fps` frames per second: "HH:MM:SS:FF", or ";" (also "." or ",")
 * before the frames for drop-frame timecode at 29.97 or 59.94. Null when it does not read.
 */
export function timecodeSeconds(timecode: string, fps: number): number | null {
	const match = /^(\d{1,2}):(\d{2}):(\d{2})([:;.,])(\d{1,3})$/.exec(timecode.trim());
	if (!match || !(fps > 0)) return null;
	const [hours, minutes, seconds, frames] = [match[1], match[2], match[3], match[5]].map(Number);
	const nominal = Math.round(fps);
	if (hours > 23 || minutes > 59 || seconds > 59 || frames >= nominal) return null;
	let frame = ((hours * 60 + minutes) * 60 + seconds) * nominal + frames;
	// Drop-frame timecode skips the first frame numbers of each minute but every tenth, so its labels keep up
	// with the clock at 29.97 (two numbers) and 59.94 (four).
	if (match[4] !== ":" && nominal % 30 === 0 && Math.abs(nominal - fps) > 0.001) {
		// Those numbers are never written: 00:01:00;00 does not exist at 29.97.
		if (seconds === 0 && minutes % 10 !== 0 && frames < nominal / 15) return null;
		const totalMinutes = hours * 60 + minutes;
		frame -= (nominal / 15) * (totalMinutes - Math.floor(totalMinutes / 10));
	}
	return frame / fps;
}

/** The format a part must share with the others: codec, picture size, transparency and the sound's layout. */
function formatKey(probe: SplitProbe): string {
	const audio = probe.audio ? `${probe.audio.channels}@${probe.audio.sampleRate}` : "none";
	return [String(probe.codec ?? "").trim().toLowerCase(), probe.width, probe.height, probe.alpha === true, audio].join("|");
}

const positive = (value: number | undefined | null): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const naturalOrder = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
/** The name without its part number: "clip (2).mov" and "clip_003.mov" become "clip". */
const stem = (name: string) => name.replace(/\.[^.]*$/, "").replace(/[\s_.-]*(?:\(\d+\)|\d+)$/, "").toLowerCase();

type Timed = { index: number; name: string; start: number; duration: number };

/** How far apart one part's end and the next one's start may be and still follow at once, in seconds. */
const slackOf = (timing: SplitTiming, fps: number) => (timing === "timecode" ? 1 / fps + 1e-6 : SLACK[timing]);
/** Whether rank `a` comes before rank `b`, value by value. */
const ranksBefore = (a: number[], b: number[]) => {
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
	return false;
};

/**
 * Times of day lie on a circle: it is cut at the longest stretch between two starts, so a recording that runs past
 * midnight stays in order (and one that runs past noon is not cut there).
 */
function unwrapMidnight(files: Timed[]): Timed[] {
	const sorted = [...files].sort((a, b) => a.start - b.start);
	// From the last start round to the first: the cut stays at midnight unless a longer stretch is found.
	let longest = sorted[0].start + DAY - sorted[sorted.length - 1].start;
	let cut = -1;
	for (let i = 0; i + 1 < sorted.length; i++) {
		const stretch = sorted[i + 1].start - sorted[i].start;
		if (stretch > longest) [longest, cut] = [stretch, i];
	}
	for (let i = 0; i <= cut; i++) sorted[i].start += DAY;
	return files;
}

/** Each file's start in seconds by every signal all files of the format have, the strongest first. */
function startTimes(members: { index: number; probe: SplitProbe }[]): { timing: SplitTiming; timed: Timed[] }[] {
	const timed = (start: (probe: SplitProbe) => number | null): Timed[] | null => {
		const list: Timed[] = [];
		for (const { index, probe } of members) {
			const at = start(probe);
			if (at === null || !Number.isFinite(at)) return null;
			list.push({ index, name: probe.name, start: at, duration: probe.duration! });
		}
		return list;
	};
	const signals: { timing: SplitTiming; timed: Timed[] }[] = [];
	const byTimecode = timed((probe) => (probe.timecode ? timecodeSeconds(probe.timecode, probe.fps!) : null));
	if (byTimecode) signals.push({ timing: "timecode", timed: unwrapMidnight(byTimecode) });
	const byCreation = timed((probe) => (positive(probe.createdAt) ? probe.createdAt / 1000 : null));
	if (byCreation) signals.push({ timing: "created", timed: byCreation });
	const byWrite = timed((probe) => (positive(probe.lastModified) ? probe.lastModified / 1000 - probe.duration! : null));
	if (byWrite) signals.push({ timing: "modified", timed: byWrite });
	return signals;
}

/** The chains of one format: each file goes after the open chain that ends closest to where it starts. */
function chains(timed: Timed[], timing: SplitTiming, fps: number, maxGap: number): Timed[][] {
	// One frame either way for timecode (a part may repeat or drop the frame at the cut); more for clock times.
	const slack = slackOf(timing, fps);
	const ordered = [...timed].sort((a, b) => a.start - b.start || naturalOrder(a.name, b.name));
	const open: Timed[][] = [];
	for (const file of ordered) {
		let best: { chain: Timed[]; rank: number[] } | null = null;
		for (const chain of open) {
			const last = chain[chain.length - 1];
			const delta = file.start - (last.start + last.duration);
			if (delta < -slack || delta > maxGap) continue;
			// Following at once beats following after a gap; then the same name without its number; then the closer end.
			const rank = [delta > slack ? 1 : 0, stem(file.name) === stem(last.name) ? 0 : 1, Math.abs(delta)];
			if (!best || ranksBefore(rank, best.rank)) best = { chain, rank };
		}
		if (best) best.chain.push(file);
		else open.push([file]);
	}
	return open;
}

/**
 * The split recordings among `probes`. A group's parts share codec, picture size, frame rate (within 0.5),
 * transparency and sound layout, and each starts within one frame of the end of the part before (or within the
 * clock's slack: 3 s for creation times, 5 s for last-written times), or after a gap of at most `maxGap`. An
 * overlap of more than that slack breaks the chain. Names only break ties. The strongest time signal that every
 * file of the format has and that joins any two of them orders them. Files with no time signal, or whose format no
 * other file shares, stay separate.
 */
export function detectSplitRecordingGroups(probes: readonly SplitProbe[], { maxGap = DEFAULT_MAX_GAP_SECONDS }: SplitOptions = {}): SplitDetection {
	const unreadable: number[] = [];
	const separate: number[] = [];
	const formats = new Map<string, { index: number; probe: SplitProbe }[]>();
	probes.forEach((probe, index) => {
		if (!probe.readable) return unreadable.push(index);
		if (!positive(probe.duration) || !positive(probe.width) || !positive(probe.height) || !positive(probe.fps)) return separate.push(index);
		const key = formatKey(probe);
		formats.set(key, [...(formats.get(key) ?? []), { index, probe }]);
	});
	const groups: SplitGroup[] = [];
	for (const members of formats.values()) {
		// Frame rates within FPS_SLACK of the class's slowest are one format.
		const byFps = [...members].sort((a, b) => a.probe.fps! - b.probe.fps!);
		const classes: (typeof members)[] = [];
		for (const member of byFps) {
			const current = classes[classes.length - 1];
			if (current && member.probe.fps! - current[0].probe.fps! <= FPS_SLACK) current.push(member);
			else classes.push([member]);
		}
		for (const same of classes) {
			// The strongest signal that joins anything: a recorder that starts each file's timecode at 00:00:00:00
			// still joins by its creation times.
			let times: { timing: SplitTiming; chains: Timed[][] } | null = null;
			for (const { timing, timed } of same.length > 1 ? startTimes(same) : []) {
				const made = chains(timed, timing, same[0].probe.fps!, maxGap);
				if (made.some((chain) => chain.length > 1)) {
					times = { timing, chains: made };
					break;
				}
			}
			if (!times) {
				separate.push(...same.map(({ index }) => index));
				continue;
			}
			for (const chain of times.chains) {
				if (chain.length < 2) {
					separate.push(chain[0].index);
					continue;
				}
				const first = chain[0].start;
				const last = chain[chain.length - 1];
				const slack = slackOf(times.timing, same[0].probe.fps!);
				groups.push({
					parts: chain.map((file, i) => {
						const previous = chain[i - 1];
						const gap = previous ? file.start - (previous.start + previous.duration) : 0;
						return { index: file.index, start: file.start - first, gapBefore: gap > slack ? gap : 0 };
					}),
					duration: last.start + last.duration - first,
					timing: times.timing,
					uncertain: times.timing === "modified",
				});
			}
		}
	}
	// Clocks of different formats need not agree: groups go by their first part's name, the same for any input order.
	groups.sort((a, b) => naturalOrder(probes[a.parts[0].index].name, probes[b.parts[0].index].name) || a.parts[0].index - b.parts[0].index);
	return { groups, separate: separate.sort((a, b) => a - b), unreadable };
}
