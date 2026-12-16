// The compound clips of a track as the sound mixers open them: a compound clip cut in two goes on playing the
// same scene, so its pieces are one sound (#1816). Opened one by one, a gate, compressor or echo inside would
// start again at every cut.
import type { CompoundElement, TimelineElement } from "./types";
import { addMediaTime } from "@/wasm";

const volumeOf = ({ params }: CompoundElement) => (typeof params.volume === "number" ? params.volume : 0);
/** One volume throughout: keys belong to their own piece, from its start. */
const isSteady = ({ animations }: CompoundElement) => {
	const volume = animations?.volume;
	return !volume || !("keys" in volume) || !Array.isArray(volume.keys) || volume.keys.length === 0;
};

/** Whether `next` goes on where `piece` ends: the same scene, in its time, as loud. */
const goesOn = (piece: CompoundElement, next: CompoundElement) =>
	next.sceneId === piece.sceneId
	&& next.startTime === piece.startTime + piece.duration
	&& next.trimStart === piece.trimStart + piece.duration
	&& isSteady(piece) && isSteady(next) && volumeOf(piece) === volumeOf(next);

/** The heard compound clips of a track, with pieces that go on from each other as one, under the first one's id. */
export function heardCompounds(elements: readonly TimelineElement[]): CompoundElement[] {
	const heard = elements.filter((element): element is CompoundElement => element.type === "compound" && element.params.muted !== true);
	if (heard.length < 2) return heard;
	const joined: CompoundElement[] = [];
	for (const piece of heard.toSorted((a, b) => a.startTime - b.startTime)) {
		const last = joined.at(-1);
		if (last && goesOn(last, piece)) joined[joined.length - 1] = { ...last, duration: addMediaTime({ a: last.duration, b: piece.duration }), trimEnd: piece.trimEnd };
		else joined.push(piece);
	}
	return joined;
}
