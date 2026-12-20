// A look through a finished video for what a person would only find by watching all of it (#1888): picture that
// stays black and sound that falls silent. It decodes the whole file, so it runs only when asked for. The same
// limits as the agent's review (agent/review-findings.ts), so both say the same about a video. The worker
// (video-check.worker.ts) decodes; video-check-client.ts starts it.
import { REVIEW_LIMITS } from "@/agent/review-findings";

/** One stretch of the video to look at, in seconds. */
export type VideoFinding = { kind: "black" | "silent"; at: number; to: number };

export type VideoCheck = {
	/** By time. */
	findings: VideoFinding[];
	/** The sound was listened to; false when this browser cannot decode it (a video made without sound has none). */
	heard: boolean;
};

export type VideoCheckReply =
	| { type: "progress"; fraction: number }
	| { type: "done"; check: VideoCheck }
	| { type: "error"; message: string };

/** The size each frame is made before its pixels are read. */
export const LOOK_WIDTH = 64;
export const LOOK_HEIGHT = 36;

/** Whether a small RGBA copy of a frame is black all over, but for a few pixels. */
export function isDarkFrame(rgba: ArrayLike<number>): boolean {
	const pixels = Math.floor(rgba.length / 4);
	let dark = 0;
	for (let index = 0; index < pixels * 4; index += 4) {
		if ((rgba[index] * 299 + rgba[index + 1] * 587 + rgba[index + 2] * 114) / 1000 <= REVIEW_LIMITS.blackPixel) dark++;
	}
	return pixels > 0 && dark / pixels >= REVIEW_LIMITS.blackFraction;
}

/** Follows a video in order and keeps each stretch of at least `minSeconds` where something held throughout. */
export function stretches(kind: VideoFinding["kind"], minSeconds: number) {
	const kept: VideoFinding[] = [];
	let open: { at: number; to: number } | null = null;
	const close = () => {
		// A hair under the limit counts: the times are sums of frame lengths.
		if (open && open.to - open.at >= minSeconds - 1e-6) kept.push({ kind, ...open });
		open = null;
	};
	return {
		add(at: number, to: number, holds: boolean) {
			if (!holds) close();
			else if (open) open.to = Math.max(open.to, to);
			else open = { at, to };
		},
		done() {
			close();
			return kept;
		},
	};
}

/** Follows the frames in order; each one shows until the next, and the last one to the end of the video. */
export function blackStretches() {
	const black = stretches("black", REVIEW_LIMITS.blackSeconds);
	let shown: { at: number; dark: boolean } | null = null;
	return {
		add(at: number, dark: boolean) {
			const from = Math.max(0, at);
			if (shown) black.add(shown.at, from, shown.dark);
			shown = { at: from, dark };
		},
		done(duration: number) {
			if (shown) black.add(shown.at, Math.max(shown.at, duration), shown.dark);
			return black.done();
		},
	};
}

/** How long each piece is whose loudest sample decides whether it is silent (seconds). */
const PIECE_SECONDS = 0.01;

/** Follows the decoded sound, one run of planar samples after the other. */
export function silentStretches() {
	const silent = stretches("silent", REVIEW_LIMITS.quietSeconds);
	let end = 0;
	return {
		add(planes: readonly Float32Array[], at: number, sampleRate: number) {
			const frames = planes[0]?.length ?? 0;
			const piece = Math.max(1, Math.round(sampleRate * PIECE_SECONDS));
			// A hole between two runs plays as silence.
			if (at > end + PIECE_SECONDS) silent.add(end, at, true);
			for (let from = 0; from < frames; from += piece) {
				const to = Math.min(frames, from + piece);
				let quiet = true;
				for (const plane of planes) {
					for (let index = from; quiet && index < to; index++) quiet = Math.abs(plane[index]) < REVIEW_LIMITS.quietPeak;
				}
				// Samples before the start (an encoder's lead-in) are not played.
				if (at + to / sampleRate > 0) silent.add(Math.max(0, at + from / sampleRate), at + to / sampleRate, quiet);
			}
			end = Math.max(end, at + frames / sampleRate);
		},
		/** `duration`: the video's length; sound that stops before its end leaves the rest silent. */
		done(duration: number) {
			if (duration > end + PIECE_SECONDS) silent.add(end, duration, true);
			return silent.done().map((finding) => ({ ...finding, to: Math.min(finding.to, Math.max(duration, finding.at)) }));
		},
	};
}
