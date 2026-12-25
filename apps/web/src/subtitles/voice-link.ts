// Captions transcribed from the timeline's sound are linked to the clip that speaks them, so they
// follow it when it is moved, trimmed, split or deleted (timeline/caption-link.ts). The mix does not
// say which clip a word came from: the clip clearly louder than every other at that moment does.
import type { MediaAsset } from "@/media/types";
import { mediaSupportsAudio } from "@/media/media-utils";
import type { SceneTracks, TScene } from "@/timeline";
import { doesElementHaveEnabledAudio } from "@/timeline/audio-separation";
import { createAudioGainResolver, isElementSilent } from "@/timeline/audio-state";
import { expandCompoundAudioTracks } from "@/timeline/compound";
import { canElementHaveAudio, hasMediaId } from "@/timeline/element-utils";
import { isTrackSilent } from "@/timeline/track-capabilities";
import { TICKS_PER_SECOND } from "@/wasm";
import type { SubtitleCue } from "./types";

/** How much louder (linear gain, about 6 dB) the speaking clip is than any other playing then. */
const CLEARLY_LOUDER = 2;

/**
 * The clip that speaks at a moment of the timeline (seconds), as the mix hears it: the audible clip
 * playing there whose gain (volume, keys, fades) is at least twice that of every other one. None when
 * no clip plays, two are about as loud (a voice over a video's own sound at full volume), or the
 * loudest plays inside a compound clip.
 */
export function speakerAt({ tracks, mediaAssets, scenes = [] }: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	scenes?: TScene[];
}): (seconds: number) => string | undefined {
	const media = new Map(mediaAssets.map((asset) => [asset.id, asset]));
	const own = new Set([...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track) => track.elements.map(({ id }) => id)));
	const expanded = expandCompoundAudioTracks({ tracks, scenes });
	const clips: { id: string; nested: boolean; start: number; end: number; gainAt: (local: number) => number }[] = [];
	for (const track of [...expanded.overlay, expanded.main, ...expanded.audio]) {
		if (isTrackSilent(track)) continue;
		for (const element of track.elements) {
			if (!canElementHaveAudio(element) || isElementSilent({ element })) continue;
			const asset = hasMediaId(element) ? media.get(element.mediaId) ?? null : null;
			if (!doesElementHaveEnabledAudio({ element, mediaAsset: asset })) continue;
			if (element.type === "video" && !mediaSupportsAudio({ media: asset })) continue;
			const start = element.startTime / TICKS_PER_SECOND;
			clips.push({
				id: element.id, nested: !own.has(element.id), start, end: start + element.duration / TICKS_PER_SECOND,
				gainAt: createAudioGainResolver({ element }),
			});
		}
	}
	return (seconds) => {
		const playing = clips
			.filter(({ start, end }) => seconds >= start && seconds < end)
			.map((clip) => ({ clip, gain: clip.gainAt(seconds - clip.start) }))
			.filter(({ gain }) => gain > 0)
			.sort((a, b) => b.gain - a.gain);
		const [top, next] = playing;
		if (!top || top.clip.nested || (next && top.gain < next.gain * CLEARLY_LOUDER)) return undefined;
		return top.clip.id;
	};
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/**
 * The cues, each linked to the clip that speaks it (`captionOf`). A cue with word timings whose words
 * come from different clips is split where the speaker changes, each part from its first word to the
 * next part's first word. A cue without word timings is linked when one clip speaks throughout it.
 */
export function linkCuesToSpeakers(cues: SubtitleCue[], speaker: (seconds: number) => string | undefined): SubtitleCue[] {
	return cues.flatMap((cue): SubtitleCue[] => {
		const end = cue.startTime + cue.duration;
		if (!cue.words?.length) {
			const samples = Array.from({ length: 5 }, (_, index) => speaker(cue.startTime + (cue.duration * (index + 0.5)) / 5));
			const id = samples[0];
			return [id !== undefined && samples.every((sample) => sample === id) ? { ...cue, captionOf: id } : cue];
		}
		const groups: { id: string | undefined; words: NonNullable<SubtitleCue["words"]> }[] = [];
		for (const word of cue.words) {
			const id = speaker(cue.startTime + (word.start + word.end) / 2);
			const last = groups.at(-1);
			if (last && last.id === id) last.words.push(word);
			else groups.push({ id, words: [word] });
		}
		if (groups.length === 1) return [groups[0].id === undefined ? cue : { ...cue, captionOf: groups[0].id }];
		return groups.map(({ id, words }, index) => {
			const from = index === 0 ? cue.startTime : cue.startTime + words[0].start;
			const to = index === groups.length - 1 ? end : cue.startTime + groups[index + 1].words[0].start;
			const shift = from - cue.startTime;
			return {
				...cue,
				text: words.map(({ text }) => text).join(" "),
				startTime: round(from),
				duration: round(to - from),
				words: words.map((word) => ({ ...word, start: round(Math.max(0, word.start - shift)), end: round(Math.min(to - from, word.end - shift)) })),
				...(id !== undefined && { captionOf: id }),
			};
		});
	});
}
