// An index of a long recording from cheap signals (scene changes, loudness peaks, spoken words), and the
// windows worth a closer look, each with the signals that surfaced it. A payoff with no words (a
// reaction, a jump, a crash) still shows up as a cut or a loud moment (pure helpers;
// scripts/footage-index.ts runs ffmpeg and keeps the index).

export type SceneChange = { time: number; score: number };
/** Momentary loudness (LUFS, 400 ms windows) every 0.1 s, from `start`. */
export type LoudnessSeries = { start: number; step: number; values: number[] };
export type IndexWord = { text: string; start: number; end: number };
export type FootageSignals = { duration: number; scenes: SceneChange[]; loudness: LoudnessSeries | null; words: IndexWord[] | null };

export type Signal = { kind: "scene" | "loud" | "keyword" | "silent-visual" | "burst"; time: number; strength: number; detail?: string };
export type FootageWindow = { start: number; end: number; score: number; signals: Signal[]; reasons: string[] };

/** The scene changes ffmpeg's `select='gt(scene,X)',metadata=print` logged: each frame's time and score. */
export function parseSceneScores(stderr: string): SceneChange[] {
	const scenes: SceneChange[] = [];
	let time: number | null = null;
	for (const line of stderr.split(/\r?\n/)) {
		const at = /pts_time:(-?\d+(?:\.\d+)?)/.exec(line);
		if (at) {
			time = Number(at[1]);
			continue;
		}
		const score = /lavfi\.scene_score=(\d+(?:\.\d+)?)/.exec(line);
		if (score && time !== null) {
			scenes.push({ time: Math.round(time * 1000) / 1000, score: Number(score[1]) });
			time = null;
		}
	}
	return scenes;
}

/** ebur128's frame log (`framelog=info`): the momentary loudness every 0.1 s. Silence reads -120. */
export function parseMomentaryLoudness(stderr: string): LoudnessSeries | null {
	const values: number[] = [];
	let start: number | null = null;
	for (const match of stderr.matchAll(/\bt:\s*(\d+(?:\.\d+)?)\s+TARGET:\S+\s+LUFS\s+M:\s*(-?\d+(?:\.\d+)?|-?inf|nan)/g)) {
		if (start === null) start = Number(match[1]);
		const value = Number(match[2]);
		values.push(Number.isFinite(value) ? Math.max(-120, Math.round(value * 10) / 10) : -120);
	}
	return start === null ? null : { start: Math.round(start * 1000) / 1000, step: 0.1, values };
}

/**
 * Moments much louder than the stretch before them: momentary loudness `rise` LU over the median of
 * the previous `baseline` seconds, and above `floor`. Each loud stretch counts once, at its peak (the
 * 400 ms window's middle).
 */
export function loudPeaks(series: LoudnessSeries, { rise = 8, baseline = 20, floor = -45 } = {}): Signal[] {
	const { values, step, start } = series;
	const span = Math.max(1, Math.round(baseline / step));
	const peaks: Signal[] = [];
	let current: Signal | null = null;
	const window: number[] = [];
	let median = -120;
	for (let i = 0; i < values.length; i++) {
		// The baseline moves slowly: its median is taken again once a second (a long recording stays fast).
		if (i % 10 === 0 && window.length) {
			const sorted = [...window].sort((a, b) => a - b);
			median = sorted[Math.floor(sorted.length / 2)];
		}
		const over = values[i] - Math.max(median, -70);
		if (window.length >= Math.min(span, 10) && values[i] > floor && over >= rise) {
			const time = Math.max(0, Math.round((start + i * step - 0.2) * 1000) / 1000);
			if (!current || time - current.time > 1.5) {
				current = { kind: "loud", time, strength: 0, detail: "" };
				peaks.push(current);
			}
			// Strength 1 at 10 LU over the baseline, at most 2: one blast after silence does not outweigh everything.
			const strength = Math.min(2, over / 10);
			if (strength > current.strength) Object.assign(current, { time, strength, detail: `${Math.round(over)} LU over the last ${baseline} s` });
		}
		window.push(values[i]);
		if (window.length > span) window.shift();
	}
	return peaks;
}

const DEFAULT_KEYWORDS = ["haha", "hahaha", "wkwk", "wkwkwk", "anjir", "anjay", "gila", "astaga", "wow", "what", "lol", "omg", "loh", "lho", "waduh", "aduh"];

/** Words that mark a reaction, and bursts of fast speech (people talking over each other, shouting). */
export function wordSignals(words: readonly IndexWord[], { keywords = DEFAULT_KEYWORDS, burstRate = 4.5 } = {}): Signal[] {
	const signals: Signal[] = [];
	const wanted = new Set(keywords.map((word) => word.toLowerCase()));
	for (const word of words) {
		const text = word.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
		if (text && (wanted.has(text) || /^(?:wk){2,}|^(?:ha){2,}/.test(text))) signals.push({ kind: "keyword", time: word.start, strength: 1, detail: word.text });
	}
	// Words per second over 3 s windows, one signal per burst.
	let last = -Infinity;
	for (let i = 0, j = 0; i < words.length; i++) {
		while (words[j] && words[j].start < words[i].start - 3) j++;
		const rate = (i - j + 1) / 3;
		if (rate >= burstRate && words[i].start - last > 5) {
			signals.push({ kind: "burst", time: words[i].start, strength: rate / burstRate, detail: `${rate.toFixed(1)} words/s` });
			last = words[i].start;
		}
	}
	return signals;
}

/**
 * Why nobody seems to speak around a time, or null: no word within `margin` seconds when the words are
 * known, otherwise sound that stays quiet (below -45 LUFS momentary) there.
 */
function quietAround(signals: FootageSignals, time: number, margin = 2): string | null {
	if (signals.words) return signals.words.some((word) => word.end > time - margin && word.start < time + margin) ? null : `no words within ${margin} s`;
	const series = signals.loudness;
	if (!series) return null;
	const from = Math.max(0, Math.floor((time - margin - series.start) / series.step)), to = Math.min(series.values.length, Math.ceil((time + margin - series.start) / series.step));
	if (to <= from) return null;
	return series.values.slice(from, to).every((value) => value < -45) ? `quiet within ${margin} s` : null;
}

export type WindowOptions = { sceneThreshold?: number; pre?: number; post?: number; gap?: number; maxLength?: number; keywords?: string[] };

/**
 * The windows to look at: signals within `gap` seconds of each other form one window, from `pre`
 * seconds before the first (the setup) to `post` after the last (the payoff), at most `maxLength`.
 * A cut where nobody speaks is marked `silent-visual`: a transcript-only pass would miss it.
 */
export function footageWindows(signals: FootageSignals, { sceneThreshold = 0.35, pre = 4, post = 3, gap = 6, maxLength = 45, keywords }: WindowOptions = {}): FootageWindow[] {
	const events: Signal[] = [];
	for (const scene of signals.scenes) {
		if (scene.score < sceneThreshold) continue;
		events.push({ kind: "scene", time: scene.time, strength: scene.score, detail: `cut, score ${scene.score.toFixed(2)}` });
		const quiet = quietAround(signals, scene.time);
		if (quiet) events.push({ kind: "silent-visual", time: scene.time, strength: 1, detail: quiet });
	}
	if (signals.loudness) events.push(...loudPeaks(signals.loudness));
	if (signals.words) events.push(...wordSignals(signals.words, keywords ? { keywords } : {}));
	events.sort((a, b) => a.time - b.time);
	const weight = (signal: Signal) => ({ scene: 0.6, loud: 0.8, keyword: 0.8, "silent-visual": 0.6, burst: 0.7 })[signal.kind] * signal.strength;
	const windows: FootageWindow[] = [];
	let group: Signal[] = [];
	const close = () => {
		if (!group.length) return;
		const first = group[0].time, last = group[group.length - 1].time;
		const start = Math.max(0, first - pre);
		const end = Math.min(signals.duration || Infinity, Math.max(last + post, start + 1), start + maxLength);
		const kinds = [...new Set(group.map((signal) => signal.kind))];
		windows.push({
			start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10,
			// Several kinds of signal together are worth more than many of one kind.
			score: Math.round(group.reduce((sum, signal) => sum + weight(signal), 0) * (1 + 0.25 * (kinds.length - 1)) * 100) / 100,
			signals: group,
			reasons: kinds.map((kind) => `${kind} ×${group.filter((signal) => signal.kind === kind).length}`),
		});
		group = [];
	};
	for (const event of events) {
		if (group.length && (event.time - group[group.length - 1].time > gap || event.time - group[0].time > maxLength - pre - post)) close();
		group.push(event);
	}
	close();
	return windows.sort((a, b) => b.score - a.score || a.start - b.start);
}

/** How much of the recording the windows cover (0 to 1), counting overlaps once. */
export function windowCoverage(windows: readonly Pick<FootageWindow, "start" | "end">[], duration: number): number {
	if (!duration) return 0;
	const sorted = [...windows].sort((a, b) => a.start - b.start);
	let covered = 0, reach = 0;
	for (const window of sorted) {
		const start = Math.max(window.start, reach);
		if (window.end > start) covered += window.end - start;
		reach = Math.max(reach, window.end);
	}
	return Math.round((covered / duration) * 1000) / 1000;
}

const clock = (seconds: number) => {
	const total = Math.max(0, Math.round(seconds));
	const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = String(total % 60).padStart(2, "0");
	return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

/** One line per window: where, how long, why. */
export function formatWindows(windows: readonly FootageWindow[]): string {
	return windows.map((window, index) => {
		const details = window.signals.slice(0, 4).map((signal) => `${signal.kind} ${clock(signal.time)}${signal.detail ? ` (${signal.detail})` : ""}`).join("; ");
		return `${index + 1}. ${clock(window.start)}–${clock(window.end)} (${Math.round(window.end - window.start)} s) score ${window.score}: ${window.reasons.join(", ")} | ${details}${window.signals.length > 4 ? "; …" : ""}`;
	}).join("\n");
}
