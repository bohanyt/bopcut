// What is asked before the files of one split recording are imported (#1623, #1624), worked out from what
// split-recording found. Pure but for the store that holds the open question (see components/split-recording-dialog).
import { create } from "zustand";
import { planSplitJoin } from "./split-join";
import type { SplitGroup, SplitProbe } from "./split-recording";

export type SplitChoice = "real-time" | "back-to-back" | "separate";

export type SplitRecording = {
	/** In the order they were recorded. `start` and `gapBefore` in seconds from the recording's start. */
	files: { name: string; start: number; duration: number; gapBefore: number }[];
	/** Seconds of picture in all files together, and from the first one's start to the last one's end. */
	footage: number;
	length: number;
	gaps: number;
	longestGap: number;
	/** The gaps are known to the frame, so they can be filled: the join lines up with sound recorded apart. */
	canKeepTime: boolean;
	/** Their names would put them in another order. */
	outOfOrder: boolean;
	/** Put in order only by when each file was last saved. */
	uncertain: boolean;
	/** The browser plays the files as they are: without gaps to fill they are joined without converting. */
	playable: boolean;
};

export type SplitQuestion = {
	recordings: SplitRecording[];
	/** Files of the same import that are in none of them. */
	others: number;
};

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const bare = (name: string) => name.replace(/\.[^.]*$/, "");

/** More real time than this between two files, over what the timecode says, and the timecode stood still between them. */
const STOPPED_TIMECODE_SECONDS = 5;
/** A recording ordered by when its files were saved is only asked about when its parts are at least this long. */
const LONG_PART_SECONDS = 30;

/**
 * Whether the files are likely enough one recording to stop an import for the question. Clips filmed one after
 * another share a format too, and follow each other with pauses: those are not asked about.
 */
export function worthAsking({ parts, timing }: SplitGroup, probes: readonly SplitProbe[]): boolean {
	const files = parts.map(({ index }) => probes[index]);
	const gaps = parts.slice(1).map(({ gapBefore }) => gapBefore);
	const followAtOnce = gaps.filter((gap) => gap === 0).length;
	switch (timing) {
		case "timecode": {
			// A camera whose timecode only runs while it records numbers every clip of the day in a row.
			const stopped = files.slice(1).some((file, index) => {
				const before = files[index];
				if (!file.createdAt || !before.createdAt) return false;
				const over = (file.createdAt - before.createdAt) / 1000 - (parts[index + 1].start - parts[index].start);
				// Some recorders write the time a file was finished: the longer file is later by what it is longer.
				return Math.min(over, over - ((file.duration ?? 0) - (before.duration ?? 0))) > STOPPED_TIMECODE_SECONDS;
			});
			return !stopped && sum(gaps) <= sum(files.map(({ duration }) => duration ?? 0));
		}
		case "created":
			return followAtOnce * 2 >= gaps.length;
		case "modified":
			return followAtOnce === gaps.length && files.slice(0, -1).every(({ duration }) => (duration ?? 0) >= LONG_PART_SECONDS);
	}
}

export function describeRecording(group: SplitGroup, probes: readonly SplitProbe[], playable: boolean): SplitRecording {
	const files = group.parts.map(({ index, start, gapBefore }) => ({ name: probes[index].name, start, duration: probes[index].duration ?? 0, gapBefore }));
	const gaps = files.map(({ gapBefore }) => gapBefore).filter((gap) => gap > 0);
	let canKeepTime = false;
	if (group.timing === "timecode") {
		try {
			planSplitJoin(files.map(({ name, start, duration }) => ({ file: name, start, duration })), { fps: probes[group.parts[0].index].fps ?? 0, alpha: false, realTime: true });
			canKeepTime = gaps.length > 0;
		} catch {
			// Too many gaps to fill, or times that do not add up: one after another still works.
		}
	}
	return {
		files, canKeepTime, playable, uncertain: group.uncertain,
		footage: sum(files.map(({ duration }) => duration)), length: group.duration,
		gaps: gaps.length, longestGap: Math.max(0, ...gaps),
		outOfOrder: files.slice(1).some(({ name }, index) => bare(files[index].name).localeCompare(bare(name), undefined, { numeric: true, sensitivity: "base" }) > 0),
	};
}

/** The choices for a question, the one that starts out chosen first. */
export function splitChoices({ recordings }: SplitQuestion): SplitChoice[] {
	const join: SplitChoice[] = recordings.some(({ canKeepTime }) => canKeepTime) ? ["real-time", "back-to-back"] : ["back-to-back"];
	// An order that is a guess joins nothing unless the person says so.
	return recordings.some(({ uncertain }) => uncertain) ? ["separate", ...join] : [...join, "separate"];
}

/** Seconds of video a choice makes out of the recordings. */
export const lengthOf = ({ recordings }: SplitQuestion, choice: SplitChoice): number =>
	sum(recordings.map(({ canKeepTime, length, footage }) => (choice === "real-time" && canKeepTime ? length : footage)));

/** Whether a choice has the recordings converted, which takes a while: gaps are filled, or the browser cannot play the files. */
export const converts = ({ recordings }: SplitQuestion, choice: SplitChoice): boolean =>
	recordings.some(({ canKeepTime, playable }) => !playable || (choice === "real-time" && canKeepTime));

type Asking = { question: SplitQuestion; answer: (choice: SplitChoice | null) => void };
/** The open question, or null. */
export const useSplitQuestion = create<{ asking: Asking | null }>(() => ({ asking: null }));

let last: Promise<unknown> = Promise.resolve();

/** Asks the person (after a question that is still open); null when they call the import off, or it ends meanwhile. */
export function askSplitQuestion(question: SplitQuestion, signal: AbortSignal): Promise<SplitChoice | null> {
	const answered = last.then(() => new Promise<SplitChoice | null>((resolve) => {
		if (signal.aborted) return resolve(null);
		const stop = () => answer(null);
		const answer = (choice: SplitChoice | null) => {
			signal.removeEventListener("abort", stop);
			useSplitQuestion.setState({ asking: null });
			resolve(choice);
		};
		signal.addEventListener("abort", stop, { once: true });
		useSplitQuestion.setState({ asking: { question, answer } });
	}));
	last = answered;
	return answered;
}
