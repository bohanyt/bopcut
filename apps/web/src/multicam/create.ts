// A multicam clip out of recordings on the timeline (#1816): an angle for each camera, the sounds beside them,
// and one piece of it in their place (pure). The recordings are lined up before (line-up-clips.ts).
import type { FrameRate } from "opencut-wasm";
import type { AudioElement, AudioTrack, CompoundElement, ElementRef, SceneTracks, TScene, TimelineElement, TimelineTrack, VideoElement, VideoTrack } from "@/timeline";
import { getBrowserTranslator } from "@/i18n/browser";
import { en } from "@/i18n/en";
import { ID_NAMES } from "@/i18n/id-names";
import { trackAudioFx, trackHasEffects } from "@/media/track-sound";
import { buildCompoundFromElements } from "@/timeline/compound";
import { frameTicksOf } from "@/timeline/cuts";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { mediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { MAX_ANGLES } from "./angles";
import { type Recording, recordingsIn } from "./line-up-clips";

/** One recording's clips that fit on one track: an angle, or a sound. */
type Lane<TClip> = { mediaId: string; name: string; clips: TClip[]; from: string };
export type MulticamParts = { angles: Lane<VideoElement>[]; sounds: Lane<AudioElement>[] };

const endOf = ({ startTime, duration }: TimelineElement) => startTime + duration;
const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
/** A clip is often named as its file: the ending says nothing about the angle. */
const withoutEnding = (name: string) => name.replace(/(?<=.)\.[a-z0-9]{2,4}$/i, "");

/** The clips in as few lanes as hold them without overlap: a file used twice at one time gives two. */
function lanesOf<TClip extends TimelineElement>(clips: readonly TClip[]): TClip[][] {
	const lanes: TClip[][] = [];
	for (const clip of clips.toSorted((a, b) => a.startTime - b.startTime)) {
		const free = lanes.find((lane) => endOf(lane.at(-1)!) <= clip.startTime);
		if (free) free.push(clip);
		else lanes.push([clip]);
	}
	return lanes;
}

/** What the recordings would become: angles in the order of their tracks from Main upward, then the sounds. */
export function multicamParts(tracks: SceneTracks, refs: readonly ElementRef[]): MulticamParts {
	const order = [tracks.main, ...tracks.overlay.toReversed(), ...tracks.audio].map(({ id }) => id);
	const placeOf = ({ clips }: Recording) => Math.min(...clips.map(({ track }) => order.indexOf(track.id)));
	const recordings = recordingsIn(tracks, refs).sort((a, b) => placeOf(a) - placeOf(b));
	const lanes = <TClip extends VideoElement | AudioElement>(type: TClip["type"]) => recordings.flatMap(({ mediaId, name, clips }) =>
		lanesOf(clips.flatMap(({ clip }) => (clip.type === type ? [clip as unknown as TClip] : []))).map((lane, index): Lane<TClip> => ({
			mediaId, name: `${withoutEnding(name)}${index > 0 ? ` (${index + 1})` : ""}`, clips: lane,
			from: clips.find(({ clip }) => clip.id === lane[0].id)!.track.id,
		})));
	return { angles: lanes<VideoElement>("video"), sounds: lanes<AudioElement>("audio") };
}

/**
 * Which recordings are heard: those that are only sound (a separate microphone), else the one camera with the
 * largest distance between its loud and its quiet moments (`ranges`, in dB by media id), which is the closest to
 * who speaks.
 */
export function chooseSound({ angles, sounds }: MulticamParts, { hasSound, ranges }: { hasSound: (mediaId: string) => boolean; ranges?: ReadonlyMap<string, number> }): string[] {
	const cameras = new Set(angles.map(({ mediaId }) => mediaId));
	const microphones = [...new Set(sounds.map(({ mediaId }) => mediaId))].filter((id) => !cameras.has(id) && hasSound(id));
	if (microphones.length > 0) return microphones;
	const heard = [...cameras].filter(hasSound);
	const range = (id: string) => ranges?.get(id) ?? 0;
	return heard.length > 0 ? [heard.reduce((best, id) => (range(id) > range(best) ? id : best))] : [];
}

/** "Multicam clip N", one above the highest number in use. */
export function nextMulticamName(scenes: readonly TScene[]): string {
	const names = [getBrowserTranslator()("multicam.clip"), en["multicam.clip"], ID_NAMES["multicam.clip"]];
	const numbers = scenes.flatMap(({ name }) => names.flatMap((base) => (name.startsWith(`${base} `) && /^\d+$/.test(name.slice(base.length + 1)) ? [Number(name.slice(base.length + 1))] : [])));
	return `${names[0]} ${Math.max(0, ...numbers) + 1}`;
}

export type BuiltMulticam = { scenes: TScene[]; compound: ElementRef; sceneId: string; angles: string[]; sound: string[] };

/**
 * Puts the recordings of the selected clips in one multicam clip. Its first piece shows angle 1, from where
 * that and the sound both run to where the sound ends; the rest is there to trim back to.
 */
export function buildMulticam({ scenes, hostSceneId, refs, fps, name, names, sound, newId }: {
	scenes: TScene[];
	hostSceneId: string;
	refs: readonly ElementRef[];
	fps: FrameRate;
	name?: string;
	/** Names for the angles, in order. */
	names?: readonly string[];
	/** The media that are heard (see chooseSound). */
	sound: readonly string[];
	newId: () => string;
}): BuiltMulticam {
	const host = scenes.find(({ id }) => id === hostSceneId);
	if (!host) throw new Error(`Scene not found: ${hostSceneId}`);
	const parts = multicamParts(host.tracks, refs);
	if (parts.angles.length === 0) throw new Error("A multicam clip needs a video.");
	if (parts.angles.length > MAX_ANGLES) throw new Error(`A multicam clip has at most ${MAX_ANGLES} angles.`);
	const inside = new Set([...parts.angles, ...parts.sounds].flatMap(({ clips }) => clips.map(({ id }) => id)));
	const elements = tracksOf(host.tracks).flatMap((track) => track.elements.flatMap(({ id }) => (inside.has(id) ? [{ trackId: track.id, elementId: id }] : [])));
	const built = buildCompoundFromElements({ scenes, hostSceneId, elements, name: name ?? nextMulticamName(scenes), transitions: false });
	const content = built.scenes.find(({ id }) => id === built.sceneId)!;
	const moved = new Map(tracksOf(content.tracks).flatMap((track) => track.elements.map((element): [string, TimelineElement] => [element.id, element])));

	const heard = new Set(sound);
	const split = new Set(parts.sounds.map(({ mediaId }) => mediaId));
	/** Its tracks say who is heard: a camera whose own sound is off (an agent adds them so) would stay silent on one that is. */
	const inScene = (clip: TimelineElement): TimelineElement => {
		const element = moved.get(clip.id)!;
		return element.type === "video" && element.isSourceAudioEnabled === false && !split.has(element.mediaId) ? { ...element, isSourceAudioEnabled: true } : element;
	};
	const trackSources: Record<string, string> = {};
	// A lane sounds as the track its first clip was on, whose effects came along.
	const fxOf = (clip: TimelineElement) => {
		const track = tracksOf(content.tracks).find(({ elements }) => elements.some(({ id }) => id === clip.id));
		return track && trackHasEffects(track) ? { audioFx: trackAudioFx(track) } : {};
	};
	const lane = <TTrack extends VideoTrack | AudioTrack>(type: TTrack["type"], { mediaId, name: label, clips, from }: Lane<TimelineElement>): TTrack => {
		const id = newId();
		trackSources[id] = from;
		return { ...buildEmptyTrack({ id, type }), name: label, muted: !heard.has(mediaId), ...fxOf(clips[0]), elements: clips.map(inScene) } as unknown as TTrack;
	};
	const angles = parts.angles.map((angle, index) => lane<VideoTrack>("video", { ...angle, name: names?.[index]?.trim() || angle.name }));
	const sounds = parts.sounds.map((each) => lane<AudioTrack>("audio", each));
	const scene: TScene = {
		...content,
		tracks: { overlay: angles, main: { ...content.tracks.main, elements: [], muted: false, hidden: false }, audio: sounds },
		compoundOrigin: { hostTrackOrder: content.compoundOrigin?.hostTrackOrder ?? [], trackSources },
		multicam: { angles: angles.map(({ id }) => id) },
	};

	const span = (tracks: readonly TimelineTrack[]) => {
		const clips = tracks.flatMap((track) => track.elements as TimelineElement[]);
		return { from: Math.min(...clips.map(({ startTime }) => startTime)), to: Math.max(...clips.map(endOf)) };
	};
	const heardTracks = [...angles, ...sounds].filter(({ muted }) => !muted);
	const [first, all, heardSpan] = [span([angles[0]]), span(angles), heardTracks.length > 0 ? span(heardTracks) : null];
	const frame = frameTicksOf(fps);
	const placePiece = (piece: CompoundElement, track: TimelineTrack): CompoundElement => {
		const full = piece.duration;
		// The first clip on Main is always at 0: starting it later would move it away from everything else there.
		const isFirst = track.id === host.tracks.main.id && !track.elements.some((other) => other.id !== piece.id && other.startTime <= piece.startTime);
		const alone = tracksOf(host.tracks).every((each) => each.elements.every(({ id }) => inside.has(id)));
		let from = heardSpan && (alone || !isFirst) ? Math.max(first.from, heardSpan.from) : isFirst && !alone ? 0 : first.from;
		let to = heardSpan ? Math.min(heardSpan.to, all.to) : first.to;
		// On whole frames, as the clips are: the start on the next one, the end on the last one.
		[from, to] = [Math.max(0, Math.round(Math.ceil(from / frame - 1e-6) * frame)), Math.round(Math.floor(to / frame + 1e-6) * frame)];
		if (to - from < frame) [from, to] = [0, full];
		return {
			...piece,
			startTime: isFirst ? ZERO_MEDIA_TIME : mediaTime({ ticks: piece.startTime + from }),
			trimStart: mediaTime({ ticks: from }), duration: mediaTime({ ticks: to - from }), trimEnd: mediaTime({ ticks: Math.max(0, full - to) }),
			angle: angles[0].id,
		};
	};
	const withPiece = <TTrack extends TimelineTrack>(track: TTrack): TTrack => (track.id === built.compound.trackId
		? { ...track, elements: track.elements.map((element) => (element.id === built.compound.elementId ? placePiece(element as CompoundElement, track) : element)) } as TTrack : track);
	return {
		scenes: built.scenes.map((each) => (each.id === scene.id ? scene : each.id !== hostSceneId ? each
			: { ...each, tracks: { overlay: each.tracks.overlay.map(withPiece), main: withPiece(each.tracks.main), audio: each.tracks.audio } })),
		compound: built.compound, sceneId: scene.id, angles: angles.map((track) => track.name),
		sound: [...new Set(heardTracks.map((track) => track.name))],
	};
}
