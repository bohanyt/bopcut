// The track-sound op: the sound effects of a whole track (media/track-sound), with the settings a clip has them in.
import { coerceParamValue, type ParamValues } from "@/params";
import { trackSoundParam } from "@/params/registry";
import { readAudioChain } from "@/media/audio-chain";
import { TRACK_SOUND_PARAM_KEYS, trackAudioFx } from "@/media/track-sound";
import { canTrackHaveAudio } from "@/timeline/track-capabilities";
import { nearest } from "../added-fields";
import { orderedTracks } from "../scene-graph";
import type { DraftContext, OpOf } from "./context";

/** `track`: its name or id. `params` change only what they name; `clear` takes the effects it has off first. */
export type TrackSoundOp = { op: "track-sound"; track: string; params?: ParamValues; clear?: boolean };

const FIELDS: Record<keyof TrackSoundOp, true> = { op: true, track: true, params: true, clear: true };
const COMMON = new Set(["onConflict", "take", "force"]);

export function trackSoundOp(ctx: DraftContext, op: OpOf<"track-sound">, result: any): void {
	const { rootSceneId, sceneOf } = ctx;
	const unknown = Object.keys(op).filter((key) => !(key in FIELDS) && !COMMON.has(key));
	if (unknown.length) throw new Error(`track-sound: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; it takes track, params and clear`);
	if (typeof op.track !== "string" || !op.track) throw new Error("track-sound needs track: the track's name or id");
	const given = op.params ?? {};
	if (typeof given !== "object" || Array.isArray(given) || (!op.clear && !Object.keys(given).length)) throw new Error('track-sound needs params, such as {"compOn": true, "compThreshold": -20}, or clear: true');
	const tracks = orderedTracks(sceneOf(rootSceneId).tracks);
	const named = tracks.filter(({ id }) => id === op.track);
	if (!named.length) named.push(...tracks.filter(({ name }) => name === op.track));
	const [track] = named;
	if (!track) throw new Error(`track-sound: no track ${op.track}`);
	if (named.length > 1) throw new Error(`track-sound: ${named.length} tracks are named ${op.track}; use the id`);
	if (!canTrackHaveAudio(track)) throw new Error(`track-sound: ${track.name} is a ${track.type} track, without sound`);
	if (track.locked) throw new Error(`track-sound: ${track.name} is locked`);

	const params: ParamValues = {};
	for (const [key, value] of Object.entries(given)) {
		const param = trackSoundParam(key);
		if (!param) {
			const meant = nearest(key, [...TRACK_SOUND_PARAM_KEYS]);
			throw new Error(`track-sound: a track's effects have no param "${key}"${meant ? `; did you mean "${meant}"?` : " (volume, fades and pitch are the clips' own)"}`);
		}
		const coerced = typeof value === "number" && !Number.isFinite(value) ? null : coerceParamValue({ param, value });
		if (coerced === null) throw new Error(`track-sound: "${key}" does not take ${JSON.stringify(value)}`);
		params[key] = coerced;
	}
	const audioFx = { ...(op.clear ? {} : trackAudioFx(track)), ...params };
	ctx.editTracks(rootSceneId, (all) => {
		const target = orderedTracks(all).find(({ id }) => id === track.id) as typeof track;
		target.audioFx = Object.keys(audioFx).length ? audioFx : undefined;
	}, { noRipple: true });
	result.track = track.name;
	result.effects = readAudioChain(audioFx);
}
