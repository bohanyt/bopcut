// What a draft left to look at (#1981): the export panel's quick checks and the draft check's flashes, run on the
// part of the timeline the draft changed, as at most five lines that each name the op that fixes it. Advice only:
// nothing here stops or changes a draft. Data only, so it costs about what opening the Export panel costs.
import { checkBeforeExport, type ExportCheck } from "@/export/check-before-export";
import { parseSourceWords } from "@/media/words";
import { getElementBounds } from "@/preview/element-bounds";
import type { TBackground } from "@/project/types";
import { calculateTotalDuration, type TimelineElement, type TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { inspectDraft } from "./draft-check";
import { orderedTracks } from "./scene-graph";
import { audibleSounds, type ReviewMedia } from "./review-checks";
import { visibleRangeElements } from "./range-view-project";

export const MAX_CHECK_LINES = 5;

type Shown = { start: number; end: number; element: TimelineElement; top: TimelineElement };

/** Every clip shown on `root`, by its place in the compound clips around it. */
function shown(root: TScene, scenes: TScene[]): Map<string, Shown> {
	const duration = calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND;
	const found = new Map<string, Shown>();
	if (!(duration > 0)) return found;
	for (const item of visibleRangeElements(root, scenes, { from: 0, to: duration, rows: 1 })) {
		const key = [...item.chain.map((parent) => parent.id), item.element.id].join("/");
		found.set(key, { start: item.start, end: item.end, element: item.element, top: item.chain[0] ?? item.element });
	}
	return found;
}

/** A clip as it is, wherever it sits on the timeline. */
const content = ({ element }: Shown) => JSON.stringify({ ...element, startTime: 0 });

/**
 * The seconds of `after` a draft changed (clips added, moved, changed or taken away), and the clips whose content it
 * changed there (a clip only moved along, as after a cut before it, is not one).
 */
export function changedPart(before: { root: TScene; scenes: TScene[] }, after: { root: TScene; scenes: TScene[] }) {
	const old = shown(before.root, before.scenes), now = shown(after.root, after.scenes);
	let from = Infinity, to = -Infinity;
	const tops = new Set<string>();
	for (const [key, clip] of now) {
		const was = old.get(key);
		if (was && was.element === clip.element && was.start === clip.start && was.end === clip.end) continue;
		const kept = was !== undefined && content(was) === content(clip);
		if (kept && was.start === clip.start && was.end === clip.end) continue;
		from = Math.min(from, clip.start, was?.start ?? Infinity);
		to = Math.max(to, clip.end, was?.end ?? -Infinity);
		if (!kept) tops.add(clip.top.id);
	}
	// What was taken away leaves its place behind, such as a gap.
	for (const [key, clip] of old) {
		if (now.has(key)) continue;
		from = Math.min(from, clip.start);
		to = Math.max(to, clip.end);
	}
	const duration = calculateTotalDuration({ tracks: after.root.tracks }) / TICKS_PER_SECOND;
	to = Math.min(to, duration);
	return to > from ? { from, to, tops } : null;
}

const time = (seconds: number) => `${Math.round(seconds * 100) / 100} s`;
const quoted = (text: string) => JSON.stringify(text.length > 24 ? `${text.slice(0, 23)}…` : text);
const refOf = (element: TimelineElement | undefined, id: string) =>
	element?.agentId ? `{agentId: ${JSON.stringify(element.agentId)}}` : `{id: ${JSON.stringify(id)}}`;
/** The same as JSON, for an op that is sent as it is written. */
const jsonRefOf = (element: TimelineElement) => JSON.stringify(element.agentId ? { agentId: element.agentId } : { id: element.id });

/** What brings a text out from under a phone app's buttons, by the side they are on. */
const UNCOVER = {
	bottom: "set params.transform.positionY smaller, to move it up",
	top: "set params.transform.positionY larger, to move it down",
	right: "make it narrower (params.caption.maxWidth on a caption, or a smaller params.fontSize), or move it above the middle of the frame",
};

type Line = { rank: number; kind: string; text: string; fix: string; id?: string };

type Looked = {
	root: TScene; scenes: TScene[];
	assets: readonly ReviewMedia[];
	canvas: { width: number; height: number };
	fps: number;
	/** What shows where no clip is: a blurred picture fills the frame, a color leaves it empty. */
	background?: TBackground;
	/** Measures text; the browser's own measuring canvas when left out (the server and tests give one). */
	measure?: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
};

/**
 * The video clips between `from` and `to` left as they came in, with bars around them, right beside a clip of the
 * same recording that was enlarged to fill the frame: a piece a cut left, forgotten. `scale` fills the frame.
 */
function leftWithBars({ root, assets, canvas, from, to }: Pick<Looked, "root" | "assets" | "canvas"> & { from: number; to: number }) {
	const num = (element: TimelineElement, key: string, fallback: number) => (typeof element.params[key] === "number" ? element.params[key] : fallback);
	return orderedTracks(root.tracks).flatMap((track) => {
		if (track.type !== "video" || track.hidden) return [];
		const clips = [...track.elements].sort((a, b) => a.startTime - b.startTime);
		return clips.flatMap((clip, index) => {
			const at = clip.startTime / TICKS_PER_SECOND;
			if (clip.type !== "video" || at >= to || at + clip.duration / TICKS_PER_SECOND <= from || clip.masks?.length || clip.attachedTo) return [];
			const media = assets.find(({ id }) => id === clip.mediaId);
			if (!media?.width || !media.height) return [];
			const across = canvas.width / media.width, down = canvas.height / media.height;
			const scale = Math.max(across, down) / Math.min(across, down);
			const placed = Object.keys(clip.animations ?? {}).some((path) => path.startsWith("transform.")) || num(clip, "transform.scaleX", 1) !== 1 || num(clip, "transform.scaleY", 1) !== 1
				|| num(clip, "transform.positionX", 0) !== 0 || num(clip, "transform.positionY", 0) !== 0;
			if (scale < 1.02 || placed) return [];
			const before = clips[index - 1], after = clips[index + 1];
			const filled = [before && before.startTime + before.duration === clip.startTime ? before : undefined, after?.startTime === clip.startTime + clip.duration ? after : undefined]
				.some((beside) => beside?.type === "video" && beside.mediaId === clip.mediaId && num(beside, "transform.scaleX", 1) >= scale - 0.01);
			return filled ? [{ clip, at, scale: Math.ceil(scale * 100) / 100 }] : [];
		});
	});
}

/**
 * The clips of one track that lie over each other after a draft and did not before it: `set` can make a clip longer
 * or move it onto its neighbour. Not refused op by op, since moving clips one after another passes through this.
 */
function newOverlaps(before: TScene, after: TScene, fps: number): Line[] {
	const old = new Map(orderedTracks(before.tracks).flatMap((track) => track.elements.map((clip: TimelineElement) => [clip.id, { clip, track: track.id }] as const)));
	const over = (a: TimelineElement, b: TimelineElement) => Math.min(a.startTime + a.duration, b.startTime + b.duration) - Math.max(a.startTime, b.startTime);
	const frame = TICKS_PER_SECOND / fps;
	return orderedTracks(after.tracks).flatMap((track) => {
		const clips: TimelineElement[] = [...track.elements].sort((a, b) => a.startTime - b.startTime);
		return clips.flatMap((left, index) => clips.slice(index + 1).flatMap((right): Line[] => {
			if (over(left, right) < frame / 2) return [];
			const [a, b] = [old.get(left.id), old.get(right.id)];
			if (a && b && a.track === b.track && over(a.clip, b.clip) >= frame / 2) return [];
			const from = right.startTime / TICKS_PER_SECOND, end = (left.startTime + left.duration) / TICKS_PER_SECOND;
			const exact = (seconds: number) => Math.round(seconds * 1000) / 1000;
			const shorter = right.startTime > left.startTime ? `{"op":"set","match":${jsonRefOf(left)},"duration":${exact((right.startTime - left.startTime) / TICKS_PER_SECOND)}} to end it there, or ` : "";
			return [{
				rank: -1, kind: "overlap", id: right.id,
				text: `${refOf(left, left.id)} and ${refOf(right, right.id)} lie over each other on the track ${track.name} from ${time(from)} to ${time(Math.min(end, (right.startTime + right.duration) / TICKS_PER_SECOND))}: one hides the other, and both are heard`,
				fix: `send ${shorter}{"op":"set","match":${jsonRefOf(right)},"start":${exact(end)}} to start it after the first, or put one of them on another track`,
			}];
		}));
	});
}

/** Cells across and down the frame when it is counted how much of it is filled. */
const CELLS = 24;

/**
 * The wide videos between `from` and `to` in a tall frame of which more than half is empty: a recording put into a
 * short as it is. `share` of the frame is filled halfway the clip, by it and all that shows with it; `scale` fills it.
 */
function mostlyEmpty({ root, assets, canvas, background, measure, from, to }: Looked & { from: number; to: number }) {
	if (canvas.height <= canvas.width || background?.type === "blur" || root.space === "3d") return [];
	const tracks = orderedTracks(root.tracks).filter((track) => !("hidden" in track && track.hidden));
	const clips = tracks.flatMap(({ elements }): TimelineElement[] => elements);
	return clips.flatMap((clip) => {
		const at = clip.startTime / TICKS_PER_SECOND;
		if (clip.type !== "video" || clip.hidden || at >= to || at + clip.duration / TICKS_PER_SECOND <= from) return [];
		const media = assets.find(({ id }) => id === clip.mediaId);
		if (!media?.width || !media.height || media.width <= media.height) return [];
		const middle = clip.startTime + clip.duration / 2;
		const boxes = clips.flatMap((shown) => {
			// A plain shape behind it all is a colored bar, not a picture that fills the frame.
			if (shown.type === "text" || (shown.type === "graphic" && shown.definitionId !== "icon") || middle < shown.startTime || middle >= shown.startTime + shown.duration) return [];
			const bounds = getElementBounds({
				element: shown, canvasSize: canvas, localTime: middle - shown.startTime, includeCompound: true, tracks: root.tracks, textContext: measure,
				mediaAsset: "mediaId" in shown ? assets.find(({ id }) => id === shown.mediaId) : undefined,
			});
			return bounds ? [bounds] : [];
		});
		let filled = 0;
		for (let cell = 0; cell < CELLS * CELLS; cell++) {
			const x = (((cell % CELLS) + 0.5) / CELLS) * canvas.width, y = ((Math.floor(cell / CELLS) + 0.5) / CELLS) * canvas.height;
			if (boxes.some(({ cx, cy, width, height }) => Math.abs(x - cx) <= width / 2 && Math.abs(y - cy) <= height / 2)) filled++;
		}
		const share = filled / (CELLS * CELLS);
		const across = canvas.width / media.width, down = canvas.height / media.height;
		return share < 0.5 ? [{ clip, at, middle: Math.round((middle / TICKS_PER_SECOND) * 10) / 10, share, scale: Math.ceil((Math.max(across, down) / Math.min(across, down)) * 100) / 100 }] : [];
	});
}

/** An icon larger than this share of the frame's short side is a poster, not a picture beside somebody. */
const LARGE_ICON = 0.55;
const ICON_SIZE = 0.25;

/**
 * The icons between `from` and `to` that fill much of the frame halfway their time: at scale 1 an icon is as wide as
 * the frame's short side, which whoever writes "scale 1" for "its own size" does not expect.
 */
function largeIcons({ root, canvas, measure, from, to }: Pick<Looked, "root" | "canvas" | "measure"> & { from: number; to: number }) {
	if (root.space === "3d") return [];
	const short = Math.min(canvas.width, canvas.height);
	return orderedTracks(root.tracks).flatMap((track) => ("hidden" in track && track.hidden ? [] : track.elements as TimelineElement[])).flatMap((clip) => {
		const at = clip.startTime / TICKS_PER_SECOND;
		if (clip.type !== "graphic" || clip.definitionId !== "icon" || clip.hidden || at >= to || at + clip.duration / TICKS_PER_SECOND <= from) return [];
		const bounds = getElementBounds({ element: clip, canvasSize: canvas, localTime: clip.duration / 2, tracks: root.tracks, textContext: measure });
		if (!bounds) return [];
		const share = Math.max(Math.abs(bounds.width), Math.abs(bounds.height)) / short;
		const keyed = Object.keys(clip.animations ?? {}).some((path) => path.startsWith("transform.scale"));
		return share > LARGE_ICON ? [{ clip, at, share, keyed }] : [];
	});
}

/** A short with fewer words than this says something in passing; it is not somebody talking. */
const SPOKEN_WORDS = 12;
const plainWord = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * How many words are heard on a tall timeline that shows none of them: a talking short without captions. 0 when it
 * has captions, when texts put there by hand say much of it, or when no recording's words are known.
 */
function wordsWithoutCaptions({ root, scenes, assets, canvas }: Pick<Looked, "root" | "scenes" | "assets" | "canvas">): number {
	if (canvas.height <= canvas.width || !assets.some(({ words }) => words)) return 0;
	const texts = [...shown(root, scenes).values()].flatMap(({ start, end, element }) => (element.type === "text" ? [{ start, end, element }] : []));
	if (texts.some(({ element }) => element.caption || element.captionOf)) return 0;
	const written = texts.map(({ start, end, element }) => ({ start, end, words: new Set(String(element.params.content ?? "").split(/\s+/).map(plainWord)) }));
	let spoken = 0, seen = 0;
	const duration = calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND;
	for (const sound of audibleSounds(root, scenes, [...assets], 0, duration)) {
		if (sound.srcEnd <= sound.src) continue;
		for (const word of parseSourceWords(assets.find(({ id }) => id === sound.mediaId)?.words) ?? []) {
			const middle = (word.start + word.end) / 2;
			if (middle < sound.src || middle > sound.srcEnd || !plainWord(word.text)) continue;
			const at = sound.from + ((middle - sound.src) / (sound.srcEnd - sound.src)) * (sound.to - sound.from);
			if (!sound.audible(at)) continue;
			spoken++;
			if (written.some(({ start, end, words }) => at >= start - 0.5 && at <= end + 0.5 && words.has(plainWord(word.text)))) seen++;
		}
	}
	return spoken >= SPOKEN_WORDS && seen < spoken * 0.4 ? spoken : 0;
}

/**
 * What to look at in seconds `from`–`to` of `root`, as lines that each name the op that fixes it: text outside the
 * frame or at its edge (only of the clips in `texts` when given), a piece that does not fill the frame, a wide video that leaves a tall frame mostly empty, an icon as large as the frame, words cut at an edit, flashes of a frame or two,
 * gaps on Main, an end with only sound, and a talking short without captions. At most `max` lines; three or more alike are folded into one line. Empty when all is right.
 */
export function checkLines({ root, scenes, assets, canvas, background, fps, measure, from, to, texts, before, max = MAX_CHECK_LINES }: Looked & {
	from: number; to: number; texts?: ReadonlySet<string>; /** The timeline before a draft: clips it put over each other are named. */ before?: TScene; max?: number;
}): string[] {
	const part = { from, to };
	const elements = new Map([...shown(root, scenes).values()].map(({ top }) => [top.id, top]));
	const lines: Line[] = before ? newOverlaps(before, root, fps) : [];
	const found = checkBeforeExport({ root, scenes, assets, missing: new Set(), canvas, measure, range: part });
	/** What plays while Main is empty, which a cut there would take out too. */
	const playingIn = (start: number, end: number): string[] => [...root.tracks.overlay, ...root.tracks.audio]
		.filter((track) => !("hidden" in track && track.hidden) && !("muted" in track && track.type === "audio" && track.muted))
		.flatMap(({ elements: clips }): TimelineElement[] => clips)
		.filter((clip) => !("hidden" in clip && clip.hidden) && clip.startTime < end * TICKS_PER_SECOND - 1 && clip.startTime + clip.duration > start * TICKS_PER_SECOND + 1)
		.map((clip) => refOf(clip, clip.id));
	const textOf = (id: string) => {
		const element = elements.get(id);
		return element?.type === "text" ? `Text ${quoted(String(element.params.content ?? ""))} ${refOf(element, id)}` : `The clip ${refOf(element, id)}`;
	};
	// The size that fits, so it is not looked for draft after draft; a text that is not too large only sits wrong.
	const placeOf = (id: string, over: number | undefined) => {
		const element = elements.get(id);
		if (over === undefined) return "set params.transform.positionX/Y nearer 0";
		if (element?.type !== "text") return "make its text smaller or shorter";
		const size = Math.max(0.1, Math.floor((Number(element.params.fontSize ?? 15) / over) * 10) / 10);
		return `set params.fontSize ${size}, or keep it large and break the line in params.content with \\n`;
	};
	for (const check of found as ExportCheck[]) {
		if (texts && "elementId" in check && check.kind.startsWith("text-") && !texts.has(check.elementId)) continue;
		if (check.kind === "text-outside") lines.push({ rank: 0, kind: check.kind, text: `${textOf(check.elementId)} at ${time(check.at)} goes outside the frame`, fix: placeOf(check.elementId, check.over), id: check.elementId });
		else if (check.kind === "cut-word") {
			lines.push({ rank: 1, kind: check.kind, text: `The word ${quoted(check.word)} is cut at ${time(check.at)} by ${refOf(elements.get(check.elementId), check.elementId)}`, fix: `set cut: "words" on it, or move its edge off the word` });
		} else if (check.kind === "gap") {
			const cut = `cut {start: ${Math.round(check.at * 1000) / 1000}, end: ${Math.round(check.to * 1000) / 1000}} closes it`;
			const playing = playingIn(check.at, check.to);
			lines.push({
				rank: 3, kind: check.kind, text: `Main is empty from ${time(check.at)} to ${time(check.to)}`,
				fix: playing.length ? `put a picture there, or make the clip before it longer; ${cut} too, but takes those seconds out of ${playing[0]}${playing.length > 1 ? ` and ${playing.length - 1} more` : ""} as well` : cut,
			});
		} else if (check.kind === "empty-end") lines.push({ rank: 3, kind: check.kind, text: `Only sound plays from ${time(check.at)} to the end at ${time(check.to)}`, fix: "trim the sound clips that run past the picture, or put a clip there" });
		else if (check.kind === "text-at-edge") lines.push({ rank: 4, kind: check.kind, text: `${textOf(check.elementId)} at ${time(check.at)} touches the edge of the frame`, fix: placeOf(check.elementId, check.over), id: check.elementId });
		else if (check.kind === "text-under-buttons") lines.push({ rank: 5, kind: check.kind, text: `${textOf(check.elementId)} at ${time(check.at)} sits where a phone app's buttons cover it`, fix: UNCOVER[check.side], id: check.elementId });
	}
	for (const { clip, at, scale } of leftWithBars({ root, assets, canvas, from, to })) {
		lines.push({ rank: 1, kind: "bars", text: `The clip ${refOf(clip, clip.id)} at ${time(at)} has bars around it, the one beside it fills the frame`, fix: `face-follow it, or set params.transform.scaleX and scaleY ${scale}`, id: clip.id });
	}
	for (const { clip, at, middle, share, scale } of mostlyEmpty({ root, scenes, assets, canvas, background, fps, measure, from, to })) {
		if (lines.some(({ kind, id }) => kind === "bars" && id === clip.id)) continue;
		lines.push({
			rank: 1, kind: "empty-frame", id: clip.id, text: `Only ${Math.round(share * 100)}% of the tall frame is filled at ${time(at)}, by the wide video ${refOf(clip, clip.id)}; the rest is empty bars`,
			fix: `send {"op":"face-follow","match":${jsonRefOf(clip)},"seen":{"x":<0-1>,"y":<0-1>},"at":${middle}}, seen being the nose in get_frames of ${time(middle)}. It fills the frame and keeps the face in the middle, so the face is not cut off. ` +
				`A short fills its frame also when nobody asked for it: keep the bars only if the person said so. A game with a facecam: split-layout instead. Nobody in it: set params.transform.scaleX and scaleY ${scale}`,
		});
	}
	const { flashes } = inspectDraft({
		root, scenes, media: [...assets], from: part.from, to: part.to, canvas, fps, signal: new AbortController().signal,
	});
	for (const flash of flashes) {
		const what = flash.kind === "flash" ? `${flash.frames}-frame flash` : `${flash.frames}-frame sliver`;
		lines.push({ rank: 2, kind: flash.kind, text: `A ${what} at ${time(flash.from)}`, fix: "lengthen the clip before or after it, or delete the short piece" });
	}
	for (const { clip, at, share, keyed } of largeIcons({ root, canvas, measure, from, to })) {
		lines.push({
			rank: 1, kind: "large-icon", id: clip.id, text: `The icon ${refOf(clip, clip.id)} at ${time(at)} is ${Math.round(share * 100)}% as wide as the frame and covers what is behind it`,
			fix: `set params.transform.scaleX and scaleY about ${ICON_SIZE}${keyed ? ", and its size keyframes to match (the path scale counts from that size)" : ""}, beside the face and clear of the captions`,
		});
	}
	const uncaptioned = wordsWithoutCaptions({ root, scenes, assets, canvas });
	if (uncaptioned) {
		lines.push({
			rank: 2, kind: "no-captions", text: `${uncaptioned} words are spoken in this tall video and no captions show them`,
			fix: 'send {"op":"captions","count":3} after the last cut. A talking short needs them also when nobody asked for them: many watch without sound. Skip them only if the person said no captions, or the recording already shows its words',
		});
	}
	if (!lines.length) return [];
	// Alike findings fold into one line that names the first.
	const kinds = new Map<string, Line[]>();
	for (const line of lines.sort((a, b) => a.rank - b.rank)) kinds.set(line.kind, [...(kinds.get(line.kind) ?? []), line]);
	/** When every clip of a track sits wrong alike, one op puts them right. */
	const together = (alike: readonly Line[]) => {
		const ids = new Set(alike.map(({ id }) => id));
		const track = orderedTracks(root.tracks).find(({ elements }) => elements.length === ids.size && elements.every(({ id }: TimelineElement) => ids.has(id)));
		return track ? ` All of them at once: match {track: ${JSON.stringify(track.name)}}.` : "";
	};
	const folded = [...kinds.values()].flatMap((alike) => alike.length >= 3
		? [`${alike.length} like this, the first: ${alike[0].text}: ${alike[0].fix}.${together(alike)}`]
		: alike.map((line) => `${line.text}: ${line.fix}.`));
	if (folded.length <= max) return folded;
	return [...folded.slice(0, max - 1), `${folded.length - max + 1} more between ${time(part.from)} and ${time(part.to)}.`];
}

/**
 * What to look at after a draft, as lines for its result: checkLines on the part of the timeline it changed, with
 * only the text it changed. Empty when all is right.
 */
export function afterDraftChecks({ before, after, ...looked }: Omit<Looked, "root" | "scenes"> & {
	before: { root: TScene; scenes: TScene[] };
	after: { root: TScene; scenes: TScene[] };
}): string[] {
	const part = changedPart(before, after);
	return part ? checkLines({ ...looked, ...after, from: part.from, to: part.to, texts: part.tops, before: before.root }) : [];
}

/** afterDraftChecks, or none when they fail: a check never costs a draft its result. */
export function checksOrNone(input: Parameters<typeof afterDraftChecks>[0]): string[] {
	try {
		return afterDraftChecks(input);
	} catch (error) {
		console.warn("The checks after a draft did not run:", error);
		return [];
	}
}
