import { type Cue, parseVttCues } from "@/retrieval/transcript-cues";
import { type CaptionWord, captionTokens } from "@/text/caption";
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
			// Text, timing and inline word times: cue settings and styling blocks are ignored.
			const { cues, skipped } = parseVttCues(input);
			return {
				captions: cues.map((cue) => {
					const words = cueWords(cue);
					return { text: cue.text, startTime: cue.start, duration: cue.end - cue.start, ...(words ? { words } : {}) };
				}),
				skippedCueCount: skipped,
				warnings: [],
			};
		}
		default:
			throw new Error("Unsupported subtitle format");
	}
}

/**
 * A cue's inline word times (`<00:00:01.140>`) as caption words from the cue's start. A timed piece
 * of several words spreads them over its span, marked approximate. Undefined when the file has none,
 * or they do not match the cue's words.
 */
function cueWords(cue: Cue): CaptionWord[] | undefined {
	if (!cue.words?.length) return undefined;
	const words = cue.words.flatMap(({ text, start, end }) => {
		const tokens = captionTokens(text);
		// The piece's own end closes its last word, so it meets the next piece's start exactly.
		const at = (i: number) => (i === tokens.length ? end : start + ((end - start) * i) / tokens.length) - cue.start;
		return tokens.map((token, i) => ({
			text: token,
			start: at(i),
			end: at(i + 1),
			...(tokens.length > 1 ? { approximate: true } : {}),
		}));
	});
	const tokens = captionTokens(cue.text);
	return words.length === tokens.length && words.every((word, i) => word.text === tokens[i]) ? words : undefined;
}

function getFileExtension({ fileName }: { fileName: string }): string {
	const extension = fileName.split(".").pop();
	return extension?.toLowerCase() ?? "";
}
