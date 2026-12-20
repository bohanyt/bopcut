import { describe, expect, test } from "bun:test";
import { resolveAnimationPathValueAtTime } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { fixture, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { elementsById, poseAt } from "./follow";
import { grownBy } from "./point-growth";
import { inPicture, lostStretches, movedAlong, onCanvas, pathKeys, type PathSample, withPath } from "./point-path";
import { keptUntil, type PointPick, pointNow, pointTimes, withoutPoint, withPoint } from "./point-plan";

const FRAME = t(1) / 30;
const sample = (i: number, x: number, y: number, lost = false): PathSample => ({ time: i * FRAME, x, y, lost });
const way = (i: number) => ({ x: 300 * Math.sin(i / 14) + i, y: 120 * Math.cos(i / 9) });
const played = (animations: ElementAnimations | undefined, time: number) => {
	const [x, y] = ["transform.positionX", "transform.positionY"].map((propertyPath) => resolveAnimationPathValueAtTime({ animations, propertyPath, localTime: time, fallbackValue: 0 }));
	return { x, y };
};
const keysOf = (samples: PathSample[], close = 0.6) => { const keys = pathKeys(samples, close); return { ...keys, animations: withPath({ animations: undefined, keys }) }; };

describe("the keyframes of a point's way", () => {
	test("stay on it at every frame, far fewer than frames, both numbers at the same moments", () => {
		const samples = Array.from({ length: 150 }, (_, i) => sample(i, way(i).x, way(i).y));
		const { x, y, lost, animations } = keysOf(samples);
		expect(lost).toEqual([]);
		expect(x.length).toBeLessThan(20);
		expect(x.map(({ time }) => time)).toEqual(y.map(({ time }) => time));
		// On frames, so each can be gone to.
		for (const { time } of x) expect(time % FRAME).toBe(0);
		for (const { time, ...at } of samples) { const now = played(animations, time); expect(Math.hypot(now.x - at.x, now.y - at.y)).toBeLessThan(1); }
	});

	test("a point that stands still takes two, trembling or not", () => {
		const { x } = keysOf(Array.from({ length: 90 }, (_, i) => sample(i, 100 + 0.2 * Math.sin(i * 2.3), 50)));
		expect(x).toHaveLength(2);
	});

	test("a short loss is bridged, a longer one is a wait at the last place it was seen", () => {
		const hidden = (i: number) => (i >= 20 && i < 24) || (i >= 60 && i < 90);
		const samples = Array.from({ length: 120 }, (_, i) => hidden(i) ? sample(i, 0, 0, true) : sample(i, i * 4, 0));
		const { lost, animations } = keysOf(samples);
		expect(lost).toEqual([{ from: 59 * FRAME, to: 90 * FRAME }]);
		expect(played(animations, 22 * FRAME).x).toBeCloseTo(88, 0);
		expect([60, 75, 89].map((i) => played(animations, i * FRAME).x)).toEqual([236, 236, 236]);
		expect(played(animations, 90 * FRAME).x).toBeCloseTo(360, 1);
		expect(lostStretches({ attachedTo: { to: ["v"], rest: {} as never, offset: { x: 0, y: 0 } }, animations, duration: t(4) })).toEqual(lost);
		// Another clip's own steps are not losses.
		expect(lostStretches({ attachedTo: { to: ["v"], rest: {} as never }, animations, duration: t(4) })).toEqual([]);
	});

	test("lost at the start and at the end: it waits where it is seen first, and where it was seen last", () => {
		const samples = Array.from({ length: 90 }, (_, i) => sample(i, i, 0, i < 30 || i > 60));
		const { lost, animations } = keysOf(samples);
		expect(lost).toEqual([{ from: 0, to: 30 * FRAME }, { from: 60 * FRAME, to: 89 * FRAME }]);
		expect([0, 15, 30, 60, 80].map((i) => Math.round(played(animations, i * FRAME).x))).toEqual([30, 30, 30, 60, 60]);
	});

	test("a frame or two between two losses are not believed", () => {
		const samples = Array.from({ length: 90 }, (_, i) => sample(i, i === 45 || i === 46 ? 900 : i, 0, i > 30 && i < 60 && i !== 45 && i !== 46));
		const { lost, animations } = keysOf(samples);
		expect(lost).toEqual([{ from: 30 * FRAME, to: 60 * FRAME }]);
		expect(played(animations, 45 * FRAME).x).toBe(30);
		// Nor in a loss that is short enough to go straight across.
		const short = keysOf(Array.from({ length: 70 }, (_, i) => sample(i, i === 33 || i === 34 ? 900 : i, 0, i > 30 && i < 37 && i !== 33 && i !== 34)));
		expect(short.lost).toEqual([]);
		expect(played(short.animations, 33 * FRAME).x).toBeCloseTo(33, 0);
	});

	test("picked again: the keyframes before stay, and the new ones come after", () => {
		const old = keysOf(Array.from({ length: 120 }, (_, i) => i > 60 ? sample(i, 0, 0, true) : sample(i, way(i).x, way(i).y)));
		const keys = pathKeys(Array.from({ length: 59 }, (_, i) => sample(61 + i, way(61 + i).x, way(61 + i).y)), 0.6);
		const next = withPath({ animations: old.animations, keys, after: 60 * FRAME });
		expect(lostStretches({ attachedTo: { to: ["v"], rest: {} as never, offset: { x: 0, y: 0 } }, animations: next, duration: t(4) })).toEqual([]);
		for (let i = 0; i < 120; i++) { const now = played(next, i * FRAME); expect(Math.hypot(now.x - way(i).x, now.y - way(i).y)).toBeLessThan(1); }
		// Seen only later on: it goes on waiting where it was until then.
		const late = pathKeys(Array.from({ length: 59 }, (_, i) => i < 20 ? sample(61 + i, 0, 0, true) : sample(61 + i, way(61 + i).x, way(61 + i).y)), 0.6);
		const waits = withPath({ animations: old.animations, keys: late, after: 60 * FRAME });
		expect(played(waits, 75 * FRAME).x).toBeCloseTo(way(60).x, 0);
		expect(played(waits, 100 * FRAME).x).toBeCloseTo(way(100).x, 0);
	});
});

describe("a way that is moved by something that bends", () => {
	const by = (time: number) => grownBy({ x: 300, y: -80 }, { scale: 1 + 0.3 * Math.sin(time / t(1)), turn: 50 * Math.sin((1.7 * time) / t(1)) });
	const moved = (samples: PathSample[], at: number[]) => { const { animations } = keysOf(samples); return { before: animations, after: movedAlong(animations, by, at) }; };
	const expectMoved = ({ before, after }: ReturnType<typeof moved>, count: number) => {
		for (let i = 0; i < count; i++) {
			const [was, is, more] = [played(before, i * FRAME), played(after, i * FRAME), by(i * FRAME)];
			expect(Math.hypot(is.x - was.x - more.x, is.y - was.y - more.y)).toBeLessThan(0.6);
		}
	};

	test("is right between its keyframes too, with a few more of them", () => {
		const both = moved(Array.from({ length: 150 }, (_, i) => sample(i, way(i).x, way(i).y)), [t(1), t(2.5)]);
		expectMoved(both, 150);
		const keys = (animations: ElementAnimations | undefined) => (animations?.["transform.positionX"] as { keys: { time: number }[] }).keys.map(({ time }) => time);
		expect(keys(both.after)).toEqual(expect.arrayContaining([...keys(both.before), t(1), t(2.5)]));
		expect(keys(both.after).length).toBeLessThan(40);
		// Moved once more, it has enough of them.
		expect(keys(movedAlong(both.after, by, []))).toEqual(keys(both.after));
	});

	test("also for one that stands still", () => {
		const both = moved(Array.from({ length: 90 }, (_, i) => sample(i, 100, 50)), []);
		expectMoved(both, 90);
	});

	test("where it waits it has no more keyframes, and goes on waiting", () => {
		const { animations } = keysOf(Array.from({ length: 120 }, (_, i) => sample(i, i * 4, 0, i >= 60 && i < 90)));
		const stops = (time: number) => by(time >= 59 * FRAME && time < 90 * FRAME ? 59 * FRAME : time);
		const after = movedAlong(animations, stops, [t(1), 59 * FRAME, 90 * FRAME]);
		expect(new Set([59, 70, 89].map((i) => played(after, i * FRAME).x)).size).toBe(1);
		expect(lostStretches({ attachedTo: { to: ["v"], rest: {} as never, offset: { x: 0, y: 0 } }, animations: after, duration: t(4) })).toEqual([{ from: 59 * FRAME, to: 90 * FRAME }]);
		expect(played(after, 100 * FRAME).x).toBeCloseTo(400 + by(100 * FRAME).x, 0);
	});
});

test("a place in the picture and back, for a video that is moved, turned, zoomed and mirrored", () => {
	const pose = { x: 120, y: -40, z: 0, rotate: 30, rotateX: 0, rotateY: 0, scaleX: -1.5, scaleY: 1.5 };
	const picture = { width: 1920, height: 1080 };
	expect(onCanvas({ x: 0.5, y: 0.5 }, pose, picture)).toEqual({ x: 120, y: -40 });
	const back = inPicture(onCanvas({ x: 0.2, y: 0.9 }, pose, picture), pose, picture);
	expect([back.x, back.y].map((share) => Math.round(share * 1e6) / 1e6)).toEqual([0.2, 0.9]);
});

// --- in a scene ---

const FPS = { numerator: 30, denominator: 1 };
const MEDIA = { width: 1280, height: 720 }, CANVAS = { width: 1920, height: 1080 };
/** A title from 1 to 5 s over a video from 0 to 4 s that starts 2 s into its file. */
function tracksWith(film: Partial<TimelineElement> = {}, title: Partial<TimelineElement> = {}): SceneTracks {
	return scene("main", {
		...fixture()[0].tracks,
		overlay: [
			{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [{ ...text("title", 1, 4), params: { content: "title", "transform.positionX": 100, "transform.positionY": -40 }, ...title } as never] },
			{ id: "t-film", name: "Film", type: "video", muted: false, hidden: false, elements: [{ ...video("film", 0, 4), trimStart: t(2), ...film } as never] },
		],
	}).tracks;
}
const pick: PointPick = { follower: "title", video: "film", at: t(2), point: { x: 0.5, y: 0.5 } };
/** The thing goes from the middle to the right by a tenth of the picture a second, and down a little. */
const thing = (time: number) => ({ x: 0.5 + (0.1 * (time - t(2))) / t(1), y: 0.5 + 0.02 * ((time - t(2)) / t(1)) ** 2 });
const seenAt = (tracks: SceneTracks, by: PointPick, lost: (time: number) => boolean = () => false) => {
	const { before, at, after } = pointTimes({ tracks, pick: by, fps: FPS })!;
	return [...before, at, ...after].map((time) => ({ time, ...thing(time), lost: lost(time) }));
};
const follow = (tracks: SceneTracks, by = pick, lost?: (time: number) => boolean) => {
	const done = withPoint({ tracks, pick: by, seen: seenAt(tracks, by, lost), media: MEDIA, canvas: CANVAS });
	if (typeof done === "string") throw new Error(done);
	return done;
};
const clip = (tracks: SceneTracks, id: string) => elementsById(tracks).get(id)!;
/** How far the title is from the thing as the film shows it, at a moment. */
const apart = (tracks: SceneTracks, time: number) => {
	const there = onCanvas(thing(time), poseAt(clip(tracks, "film"), tracks, time, false), CANVAS), title = poseAt(clip(tracks, "title"), tracks, time, false);
	return { x: title.x - there.x, y: title.y - there.y };
};
const changed = (tracks: SceneTracks, id: string, change: (element: TimelineElement) => Partial<TimelineElement>): SceneTracks => ({
	...tracks, overlay: tracks.overlay.map((track) => ({ ...track, elements: track.elements.map((element) => element.id === id ? { ...element, ...change(element) } : element) })) as SceneTracks["overlay"],
});

describe("a title on a point of a film", () => {
	test("is looked for at every frame while both are there, at the film's own times", () => {
		const times = pointTimes({ tracks: tracksWith({ retime: { rate: 2 } } as never), pick, fps: FPS })!;
		expect([times.before[0], times.before.length, times.after.length, times.after.at(-1)]).toEqual([t(1), 30, 59, t(4) - FRAME]);
		expect([t(1), t(2)].map(times.sourceOf)).toEqual([4, 6]);
		expect(pointTimes({ tracks: tracksWith(), pick: { ...pick, at: t(4.5) }, fps: FPS })).toBeUndefined();
	});

	test("stays as far from it as it was when it was picked, and so it does when the film is moved, zoomed and turned later", () => {
		const { tracks, keys, lost, lostShare, travel } = follow(tracksWith());
		expect([lost, lostShare]).toEqual([[], 0]);
		expect(keys).toBeLessThan(8);
		expect(travel).toBeGreaterThan(500);
		for (const at of [1, 1.5, 2, 3, 3.9]) { const { x, y } = apart(tracks, t(at)); expect(Math.hypot(x - 100, y + 40)).toBeLessThan(1); }
		expect(follow(tracksWith()).replaced).toBe(false);
		// Put on it anew, the way it went by itself is gone, which is said.
		expect(follow(changed(tracks, "title", () => ({ attachedTo: undefined }))).replaced).toBe(true);
		const moved = changed(tracks, "film", ({ params }) => ({ params: { ...params, "transform.positionX": 200, "transform.scaleX": 2, "transform.scaleY": 2, "transform.rotate": 90 } }));
		// Twice as far, and turned with it.
		for (const at of [1, 2, 3.9]) { const { x, y } = apart(moved, t(at)); expect(Math.hypot(x - 80, y - 200)).toBeLessThan(2); }
	});

	test("on a film that is zoomed and moved already when it is picked", () => {
		const { tracks } = follow(tracksWith({ params: { "transform.positionX": -300, "transform.positionY": 80, "transform.scaleX": 1.7, "transform.scaleY": 1.7 } }));
		const was = apart(tracks, t(2));
		for (const at of [1, 3, 3.9]) { const { x, y } = apart(tracks, t(at)); expect(Math.hypot(x - was.x, y - was.y)).toBeLessThan(1); }
		const now = poseAt(clip(tracks, "title"), tracks, t(2), false);
		expect(Math.hypot(now.x - 100, now.y + 40)).toBeLessThan(0.1);
	});

	test("picked again where it was lost, its keyframes before stay and it goes on as far from the point as it was", () => {
		const hidden = (time: number) => time >= t(3);
		const { tracks, lost } = follow(tracksWith(), pick, hidden);
		expect(lost).toEqual([{ from: t(3) - FRAME, to: t(4) - FRAME }]);
		const title = clip(tracks, "title");
		const keep = keptUntil(title, t(3.5), FPS);
		expect(keep).toBe(t(3) - FRAME);
		const again: PointPick = { ...pick, at: t(3.5), point: thing(t(3.5)), again: true, keep };
		expect(seenAt(tracks, again)[0].time).toBe(t(3));
		const next = follow(tracks, again).tracks;
		expect(lostStretches(clip(next, "title"))).toEqual([]);
		for (let time: number = t(1); time < t(4); time += FRAME) { const { x, y } = apart(next, time); expect(Math.hypot(x - 100, y + 40)).toBeLessThan(1); }
		const early = (tracks: SceneTracks) => JSON.stringify((clip(tracks, "title").animations?.["transform.positionX"] as { keys: { time: number; value: number }[] }).keys.filter(({ time }) => time < t(1.9)).map(({ time, value }) => [time, value]));
		expect(early(next)).toBe(early(tracks));
		// Outside of a loss: from the frame of the playhead on.
		expect(keptUntil(title, t(2), FPS)).toBe(t(2) - FRAME);
		expect(keptUntil(title, t(1), FPS)).toBeUndefined();
	});

	test("knows where the point is now, also while it is lost", () => {
		const { tracks } = follow(tracksWith());
		const now = pointNow({ follower: clip(tracks, "title"), video: clip(tracks, "film"), at: t(3), media: MEDIA, canvas: CANVAS })!;
		expect(Math.hypot(now.x - thing(t(3)).x, now.y - thing(t(3)).y)).toBeLessThan(0.001);
	});

	test("let go it stays where it is seen, with no keyframes and no link", () => {
		const { tracks } = follow(tracksWith());
		const free = withoutPoint({ tracks, id: "title", time: t(3) });
		const title = clip(free, "title");
		expect(title.attachedTo).toBeUndefined();
		expect(title.animations).toBeUndefined();
		const [now, was] = [poseAt(title, free, t(1), false), poseAt(clip(tracks, "title"), tracks, t(3), false)];
		expect(Math.hypot(now.x - was.x, now.y - was.y)).toBeLessThan(0.1);
	});

	describe("that also grows and turns with the thing", () => {
		/** 1.2 times as large and 20 degrees further round each second, as against the pick at 2 s. */
		const then = (time: number) => ({ scale: 1.2 ** ((time - t(2)) / t(1)), turn: 20 * ((time - t(2)) / t(1)) });
		const growing = (tracks: SceneTracks, by: PointPick, from = t(2) as number, lost?: (time: number) => boolean) => {
			const seen = seenAt(tracks, by, lost).map((at) => ({ ...at, scale: then(at.time).scale / then(from).scale, turn: ((then(at.time).turn - then(from).turn) * Math.PI) / 180 }));
			const done = withPoint({ tracks, pick: by, seen, media: MEDIA, canvas: CANVAS });
			if (typeof done === "string") throw new Error(done);
			return done;
		};
		const both: PointPick = { ...pick, size: true, turn: true };
		const START = { params: { content: "title", "transform.positionX": 100, "transform.positionY": -40, "transform.scaleX": 0.8, "transform.scaleY": 1.2, "transform.rotate": 10 } };
		/** The title is there as it was at the pick, grown and turned with the thing. */
		const expectOn = (tracks: SceneTracks, time: number, way = then, picture = onCanvas) => {
			const title = poseAt(clip(tracks, "title"), tracks, time, false), { scale, turn } = way(time);
			const there = picture(thing(time), poseAt(clip(tracks, "film"), tracks, time, false), CANVAS), away = grownBy({ x: 100, y: -40 }, { scale, turn });
			expect(Math.hypot(title.x - there.x - away.x, title.y - there.y - away.y)).toBeLessThan(2);
			expect(Math.abs(title.scaleX / (0.8 * scale) - 1)).toBeLessThan(0.012);
			expect(Math.abs(title.scaleY / (1.2 * scale) - 1)).toBeLessThan(0.012);
			expect(Math.abs(title.rotate - 10 - turn)).toBeLessThan(0.8);
		};

		test("is as it was when it was picked, and from there as much larger and further round as the thing", () => {
			const done = growing(tracksWith({}, START as never), both);
			for (const at of [1, 1.5, 2, 3, 3.9]) expectOn(done.tracks, t(at));
			expect(clip(done.tracks, "title").attachedTo).toMatchObject({ size: 0.8, turn: 10 });
			expect([done.size, done.turn].flatMap((range) => range!.map((value) => Math.round(value * 10) / 10))).toEqual([0.8, 1.4, -20, 39.3]);
			expect((clip(done.tracks, "title").animations?.["transform.rotate"] as { keys: unknown[] }).keys.length).toBeLessThan(10);
			expect(done.replaced).toBe(false);
			const now = pointNow({ follower: clip(done.tracks, "title"), video: clip(done.tracks, "film"), at: t(3), media: MEDIA, canvas: CANVAS })!;
			expect(Math.hypot(now.x - thing(t(3)).x, now.y - thing(t(3)).y)).toBeLessThan(0.002);
		});

		test("only the one that was asked for", () => {
			const size = clip(growing(tracksWith({}, START as never), { ...pick, size: true }).tracks, "title");
			expect(Object.keys(size.animations!).sort()).toEqual(["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY"]);
			expect([size.attachedTo!.size, size.attachedTo!.turn]).toEqual([0.8, undefined]);
			const turn = clip(growing(tracksWith({}, START as never), { ...pick, turn: true }).tracks, "title");
			expect(Object.keys(turn.animations!).sort()).toEqual(["transform.positionX", "transform.positionY", "transform.rotate"]);
			expect([turn.attachedTo!.size, turn.attachedTo!.turn]).toEqual([undefined, 10]);
		});

		test("the other way round in a film that is mirrored", () => {
			const tracks = tracksWith({ params: { "transform.scaleX": -1, "transform.scaleY": 1 } }, START as never);
			const { tracks: after } = growing(tracks, { ...both, offset: { x: 100, y: -40 } });
			for (const at of [1, 2, 3.9]) expectOn(after, t(at), (time) => ({ scale: then(time).scale, turn: -then(time).turn }));
		});

		test("lost it waits as large and as far round as it was, and picked again it goes on from that", () => {
			const { tracks, lost } = growing(tracksWith({}, START as never), both, t(2), (time) => time >= t(3));
			expect(lost).toHaveLength(1);
			const waits = poseAt(clip(tracks, "title"), tracks, t(3.8), false), last = poseAt(clip(tracks, "title"), tracks, t(3) - FRAME, false);
			expect([waits.scaleX, waits.rotate]).toEqual([last.scaleX, last.rotate]);
			const keep = keptUntil(clip(tracks, "title"), t(3.5), FPS)!;
			const since = { scale: then(t(3.5)).scale / then(keep).scale, turn: ((then(t(3.5)).turn - then(keep).turn) * Math.PI) / 180 };
			// It goes on as it did, whatever is asked now.
			const next = growing(tracks, { ...pick, at: t(3.5), point: thing(t(3.5)), again: true, keep, since }, t(3.5)).tracks;
			for (let time: number = t(1); time < t(4); time += 3 * FRAME) expectOn(next, time);
			expect(clip(next, "title").attachedTo).toEqual(clip(tracks, "title").attachedTo!);
		});

		test("let go it stays as it is seen; picked anew without, it keeps the size it has then", () => {
			const { tracks } = growing(tracksWith({}, START as never), both);
			const was = poseAt(clip(tracks, "title"), tracks, t(3), false);
			const free = withoutPoint({ tracks, id: "title", time: t(3) });
			expect(clip(free, "title").animations).toBeUndefined();
			const anew = growing(tracks, { ...pick, at: t(3), point: thing(t(3)) }, t(3)).tracks;
			expect(Object.keys(clip(anew, "title").animations!).sort()).toEqual(["transform.positionX", "transform.positionY"]);
			for (const [on, at] of [[free, 1], [anew, 1], [anew, 3]] as const) {
				const now = poseAt(clip(on, "title"), on, t(at), false);
				expect([now.scaleX - was.scaleX, now.scaleY - was.scaleY, now.rotate - was.rotate].every((off) => Math.abs(off) < 0.001)).toBe(true);
			}
		});

		test("its own growing makes way, which is said", () => {
			const keys = [0, 2].map((at) => ({ id: `k${at}`, time: t(at), value: 1 + at / 4, segmentToNext: "linear", tangentMode: "flat" }));
			const title = { ...START, animations: { "transform.scaleX": { keys }, "transform.scaleY": { keys } } } as never;
			expect(growing(tracksWith({}, title), pick).replaced).toBe(false);
			const done = growing(tracksWith({}, title), { ...pick, size: true });
			expect(done.replaced).toBe(true);
			expect(poseAt(clip(done.tracks, "title"), done.tracks, t(2), false).scaleX).toBeCloseTo(1.25, 2);
		});
	});

	test("cannot be put on a film that follows the title itself", () => {
		const tracks = tracksWith({ attachedTo: { to: ["title"], rest: poseAt(clip(tracksWith(), "title"), tracksWith(), 0, false) } });
		expect(withPoint({ tracks, pick, seen: seenAt(tracks, pick), media: MEDIA, canvas: CANVAS })).toBe("loop");
	});
});
