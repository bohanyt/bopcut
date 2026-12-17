// Properties that follow a property of another clip of their scene. What such a property does is stored as ordinary
// keyframes, so all that reads keyframes (the preview, the export, the sound) needs to know nothing of it; they are
// worked out here, from the two clips as they are, whenever one of them changes.
import { elementsById } from "@/attach/follow";
import { wentOnAs, withClips } from "@/attach/links";
import { isLeafChannelData } from "@/animation/channel-data";
import { followedChannel, followingChannels, joinedChannels, samePlay } from "@/animation/follow";
import { isScalarChannel, getScalarChannelValueAtTime } from "@/animation/interpolation";
import { setChannel } from "@/animation/keyframes";
import { limitsOf } from "@/animation/limits";
import { atRest, bakeRule, getFollow } from "@/animation/rule-edits";
import type { AnimationPath, ElementAnimations, PropertyFollow, ScalarAnimationChannel } from "@/animation/types";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { type AnimationPathDescriptor, resolveAnimationTarget } from "./animation-targets";

const clipsOf = ({ overlay, main, audio }: SceneTracks): TimelineElement[] => [...overlay, main, ...audio].flatMap((track: TimelineTrack): TimelineElement[] => track.elements);
const follows = ({ animations }: TimelineElement): boolean => followingChannels(animations).length > 0;

const scalarOf = (animations: ElementAnimations | undefined, path: AnimationPath): ScalarAnimationChannel | undefined => {
	const data = animations?.[path];
	return data && isLeafChannelData(data) && isScalarChannel(data) ? data : undefined;
};

/** A property that is a number, with its own value; nothing for another one, and for one the clip does not have. */
export function numberTarget(element: TimelineElement, path: AnimationPath): { target: AnimationPathDescriptor; value: number } | undefined {
	const target = resolveAnimationTarget({ element, path });
	const value = target?.getBaseValue();
	return target && typeof value === "number" ? { target, value } : undefined;
}

/** What a property is at a moment of the timeline, without what a wiggle, a sway or a spring adds: before the clip as it starts, after it as it ends. */
export function propertyValueAt(element: TimelineElement, path: AnimationPath, time: number): number | undefined {
	const found = numberTarget(element, path);
	return found && getScalarChannelValueAtTime({
		channel: scalarOf(atRest(element.animations), path), time: Math.max(0, Math.min(time - element.startTime, element.duration)), fallbackValue: found.value, limits: found.target.limits,
	});
}

/** Each following property of one state of a scene, worked out once and what is followed first. */
function workedOut(tracks: SceneTracks) {
	const clips = elementsById(tracks);
	const known = new Map<string, ScalarAnimationChannel | null>();
	/** The channel as it is now; null for one whose clip, or property there, is gone. */
	const channelOf = (element: TimelineElement, path: AnimationPath): ScalarAnimationChannel | null | undefined => {
		const channel = scalarOf(element.animations, path);
		if (!channel?.follow) return channel;
		const name = `${element.id}\u0000${path}`;
		const ready = known.get(name);
		if (ready !== undefined) return ready;
		// A circle is refused where it would be made; in a project that has one, it ends here.
		known.set(name, channel);
		const { follow } = channel;
		const limits = resolveAnimationTarget({ element, path })?.limits;
		const pieces = follow.to.flatMap((id) => {
			const clip = clips.get(id);
			const found = clip && clip.id !== element.id ? numberTarget(clip, follow.path) : undefined;
			return clip && found ? [{ clip, value: found.value, limits: found.target.limits, channel: channelOf(clip, follow.path) ?? scalarOf(clip.animations, follow.path) }] : [];
		}).sort((one, other) => one.clip.startTime - other.clip.startTime);
		let next: ScalarAnimationChannel | null = null;
		if (pieces.length > 0) {
			const played = pieces.map(({ clip, ...piece }) => followedChannel({ source: { ...piece, start: clip.startTime - element.startTime }, follow, limits }));
			// The pieces of a clip that was only cut still do the same: each of them has it all.
			const channels = played.every((other) => samePlay(played[0], other, false)) ? played[0] : joinedChannels(pieces.map(({ clip, value, channel: own, limits: there }) => {
				const start = clip.startTime - element.startTime;
				const keyed = own?.rule
					? scalarOf(bakeRule({ animations: { [follow.path]: own }, propertyPath: follow.path, value, limits: there, duration: clip.duration, idPrefix: clip.id }), follow.path) : own;
				return { from: start + Math.round(follow.delay * TICKS_PER_SECOND), channel: followedChannel({ source: { channel: keyed, value, limits: there, start }, follow, limits }) };
			}));
			next = { ...channels, follow };
			if (samePlay(channel, next)) next = channel;
		}
		known.set(name, next);
		return next;
	};
	return channelOf;
}

/** The property with the movement it has now, as its own. */
function onItsOwn(element: TimelineElement, animations: ElementAnimations | undefined, path: AnimationPath): ElementAnimations | undefined {
	const channel = scalarOf(animations, path);
	if (!channel?.follow) return animations;
	const { follow: _, ...own } = channel;
	if (own.rule) return setChannel({ animations, propertyPath: path, channel: own });
	// Where what it followed goes further than it can go itself, its keyframes stop there too.
	return bakeRule({ animations, propertyPath: path, value: 0, limits: resolveAnimationTarget({ element, path })?.limits, duration: element.duration });
}

function upToDate(tracks: SceneTracks): SceneTracks {
	const channelOf = workedOut(tracks);
	return withClips(tracks, (element) => {
		let { animations } = element;
		for (const [path] of followingChannels(element.animations)) {
			const next = channelOf(element, path);
			if (!next) animations = onItsOwn(element, animations, path);
			else if (next !== scalarOf(element.animations, path)) animations = { ...animations, [path]: next };
		}
		return animations === element.animations ? element : { ...element, animations };
	});
}

/** The tracks with what follows another clip where that one takes it now: for content that was built or changed as a whole. */
export const followersUpToDate = (tracks: SceneTracks): SceneTracks => (clipsOf(tracks).some(follows) ? upToDate(tracks) : tracks);

/** The same for whole scenes. */
export const scenesUpToDate = <S extends { tracks: SceneTracks }>(scenes: S[]): S[] => {
	const next = scenes.map((scene) => {
		const tracks = followersUpToDate(scene.tracks);
		return tracks === scene.tracks ? scene : { ...scene, tracks };
	});
	return next.every((scene, index) => scene === scenes[index]) ? scenes : next;
};

/** No trace of how it was worked out among the numbers. */
const tidy = (value: number) => Math.round(value * 1e9) / 1e9 + 0;

/**
 * How `element` follows what it follows (`follow`), once both were changed, so that it shows the keyframes the change
 * gave it; nothing where no number does that. `amount`: how much it followed before, which stays where it can.
 */
function fitted({ element, path, follow, amount, clips }: { element: TimelineElement; path: AnimationPath; follow: PropertyFollow; amount: number; clips: ReadonlyMap<string, TimelineElement> }): PropertyFollow | undefined {
	const wanted = scalarOf(element.animations, path);
	const pieces = follow.to.flatMap((id) => clips.get(id) ?? []).sort((one, other) => one.startTime - other.startTime);
	const found = pieces[0] && numberTarget(pieces[0], follow.path);
	if (!wanted || !found) return undefined;
	const there = followedChannel({
		source: { channel: scalarOf(pieces[0].animations, follow.path), value: found.value, limits: found.target.limits, start: pieces[0].startTime - element.startTime },
		follow: { amount: 1, offset: 0, delay: follow.delay }, limits: undefined,
	});
	const until = pieces[1] ? pieces[1].startTime - element.startTime + follow.delay * TICKS_PER_SECOND : Number.POSITIVE_INFINITY;
	const points = there.keys.filter(({ time }, index) => index === 0 || time < until)
		.map(({ time, value }) => ({ from: value, to: getScalarChannelValueAtTime({ channel: { keys: wanted.keys }, time, fallbackValue: 0 }) }));
	const [low, high] = [points.reduce((one, other) => (other.from < one.from ? other : one)), points.reduce((one, other) => (other.from > one.from ? other : one))];
	const by = high.from - low.from < 1e-9 ? amount : tidy((high.to - low.to) / (high.from - low.from));
	const offset = tidy(low.to - by * low.from);
	return points.every(({ from, to }) => Math.abs(by * from + offset - to) <= 1e-6 * Math.max(1, Math.abs(to))) ? { ...follow, amount: by, offset } : undefined;
}

const sameAmounts = (one: PropertyFollow, other: PropertyFollow) => one.amount === other.amount && one.offset === other.offset;

/**
 * The tracks of `after`, where every clip of `before` was changed at once (content fitted to another frame): what follows
 * another clip is as it was changed itself, and follows from there on.
 */
export function followersRefitted({ before, after }: { before: SceneTracks; after: SceneTracks }): SceneTracks {
	if (!clipsOf(after).some(follows)) return after;
	const was = elementsById(before), clips = elementsById(after);
	return followersUpToDate(withClips(after, (element) => {
		let { animations } = element;
		for (const [path, channel] of followingChannels(element.animations)) {
			const { follow } = channel;
			const amount = getFollow({ animations: was.get(element.id)?.animations, propertyPath: path })?.amount ?? follow.amount;
			const next = fitted({ element, path, follow, amount, clips });
			if (next && !sameAmounts(next, follow)) animations = { ...animations, [path]: { ...channel, follow: next } };
		}
		return animations === element.animations ? element : { ...element, animations };
	}));
}

/**
 * The properties that follow another clip after an edit: `before` and `after` are one scene's tracks before and after
 * it. One whose clip was split follows its pieces; one whose clip is gone keeps its movement, as its own. Where the
 * edit changed both clips, as a drag of both does, the one that follows does not go twice as far.
 */
export function followProperties({ before, after }: { before: SceneTracks; after: SceneTracks }): SceneTracks {
	if (before === after || !clipsOf(after).some(follows)) return after;
	const was = elementsById(before), now = elementsById(after);
	const goesOnAs = wentOnAs({ before, after });
	return upToDate(withClips(after, (element) => {
		let { animations } = element;
		for (const [path, channel] of followingChannels(element.animations)) {
			const to = [...new Set(channel.follow.to.flatMap(goesOnAs))].filter((id) => id !== element.id);
			let follow = to.length === channel.follow.to.length && to.every((id, index) => id === channel.follow.to[index]) ? channel.follow : { ...channel.follow, to };
			const old = scalarOf(was.get(element.id)?.animations, path);
			if (old?.follow && !sameAmounts(old.follow, follow) && !samePlay({ keys: old.keys }, { keys: channel.keys }) && to.some((id) => was.get(id) !== now.get(id))) {
				const { amount, offset } = old.follow;
				follow = fitted({ element, path, follow, amount, clips: now }) ?? { ...follow, amount, offset };
			}
			if (follow !== channel.follow) animations = { ...animations, [path]: { ...channel, follow } };
		}
		return animations === element.animations ? element : { ...element, animations };
	}));
}

/** The clip following only the clips that `stays` says are still with it; what followed another one keeps its movement, as its own. */
export function followingOnly<E extends TimelineElement>(element: E, stays: (followed: string) => boolean = () => false): E {
	const animations = followingChannels(element.animations).reduce<ElementAnimations | undefined>((next, [path, { follow }]) => (follow.to.every(stays) ? next : onItsOwn(element, next, path)), element.animations);
	return animations === element.animations ? element : { ...element, animations };
}

/** The same for every clip, as `letGo` does with the attached ones. */
export const letPropertiesGo = ({ tracks, staysWith }: { tracks: SceneTracks; staysWith: (element: TimelineElement, followed: string) => boolean }): SceneTracks =>
	withClips(tracks, (element) => followingOnly(element, (followed) => staysWith(element, followed)));

/** The animations of a copy: it follows the copies of the clips the original follows (`copyOf` gives a copy's id), or the same ones where they are not copied. */
export function animationsOfCopy(animations: ElementAnimations | undefined, copyOf: (id: string) => string | undefined): ElementAnimations | undefined {
	return followingChannels(animations).reduce<ElementAnimations | undefined>((next, [path, channel]) => {
		const copied = channel.follow.to.flatMap((id) => copyOf(id) ?? []);
		return copied.length > 0 ? { ...next, [path]: { ...channel, follow: { ...channel.follow, to: copied } } } : next;
	}, animations);
}

/** The clips with a property that follows one of this clip: any of its properties, or one of `paths`. */
export const clipsFollowing = (tracks: SceneTracks, id: string, paths?: readonly AnimationPath[]): string[] =>
	clipsOf(tracks).filter(({ animations }) => followingChannels(animations).some(([, { follow }]) => follow.to.includes(id) && (!paths || paths.includes(follow.path)))).map((clip) => clip.id);

// --- giving a property something to follow, and taking it away ---

/** The clips that follow each other from one property up to another, by id; nothing when the first does not follow the second in any way. */
export function chainBetween({ tracks, from, to }: { tracks: SceneTracks; from: { id: string; path: AnimationPath }; to: { id: string; path: AnimationPath } }): string[] | undefined {
	const clips = elementsById(tracks);
	const seen = new Set<string>();
	const search = (id: string, path: AnimationPath): string[] | undefined => {
		if (id === to.id && path === to.path) return [id];
		const name = `${id}\u0000${path}`;
		if (seen.has(name)) return undefined;
		seen.add(name);
		const follow = getFollow({ animations: clips.get(id)?.animations, propertyPath: path });
		for (const next of follow?.to ?? []) {
			const rest = search(next, follow!.path);
			if (rest) return [id, ...rest];
		}
		return undefined;
	};
	return search(from.id, from.path);
}

/** The animations of `element` (a clip of `tracks`, or one about to be) with a property that follows another clip of them; its own keyframes there go. */
export function withFollow({ tracks, element, path, follow }: { tracks: SceneTracks; element: TimelineElement; path: AnimationPath; follow: PropertyFollow }): ElementAnimations | undefined {
	const linked = { ...element, animations: { ...element.animations, [path]: { keys: [], follow } } };
	const channel = workedOut(tracks)(linked, path);
	return channel ? { ...element.animations, [path]: channel } : element.animations;
}

/** The distance (`offset`), or for a size the proportion (`amount`), between two properties as they are at a moment of the timeline: following in step, the one stays as it is there. */
export function followFrom({ element, path, followed, followedPath, time, amount = 1 }: {
	element: TimelineElement; path: AnimationPath; followed: TimelineElement; followedPath: AnimationPath; time: number; amount?: number;
}): Pick<PropertyFollow, "amount" | "offset"> {
	const [own, there] = [propertyValueAt(element, path, time) ?? 0, propertyValueAt(followed, followedPath, time) ?? 0];
	const isSize = (name: AnimationPath) => limitsOf(name)?.minMagnitude !== undefined;
	if (amount === 1 && isSize(path) && isSize(followedPath) && there !== 0) return { amount: tidy(own / there), offset: 0 };
	return { amount, offset: tidy(own - there * amount) };
}

/** The clip with a property that follows no more: it stays as it is at a moment of the timeline, without keyframes. */
export function withoutFollow<E extends TimelineElement>(element: E, path: AnimationPath, time: number): E {
	const value = propertyValueAt(element, path, time);
	const still = { ...element, animations: setChannel({ animations: element.animations, propertyPath: path, channel: undefined }) };
	const target = resolveAnimationTarget({ element: still, path });
	return value === undefined || !target ? still : (target.setBaseValue({ value }) as E);
}
