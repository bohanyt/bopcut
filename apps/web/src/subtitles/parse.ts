import { parseVttCues } from "@/retrieval/transcript-cues";
import { parseAss } from "./ass";
import { parseSrt } from "./srt";
import type { ParseSubtitleResult } from "./types";
export type { ParseSubtitleResult, SubtitleCue } from "./types";

export function parseSubtitleFile({
	fileName,
	input,
}: {
	fileName: string;
	input: string;
}): ParseSubtitleResult {
	const extension = getFileExtension({ fileName });

	switch (extension) {
		case "srt":
			return parseSrt({ input });
		case "ass":
			return parseAss({ input });
		case "vtt": {
			// Text and timing only, like SRT: cue settings and styling blocks are ignored.
			const { cues, skipped } = parseVttCues(input);
			return {
				captions: cues.map(({ text, start, end }) => ({ text, startTime: start, duration: end - start })),
				skippedCueCount: skipped,
				warnings: [],
			};
		}
		default:
			throw new Error("Unsupported subtitle format");
	}
}

function getFileExtension({ fileName }: { fileName: string }): string {
	const extension = fileName.split(".").pop();
	return extension?.toLowerCase() ?? "";
}
