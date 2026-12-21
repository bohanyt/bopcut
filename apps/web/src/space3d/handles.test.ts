import { describe, expect, test } from "bun:test";
import { Canvas, GlobalFonts } from "@napi-rs/canvas";
import { Euler, Group, Matrix4, Quaternion, Vector3 } from "three";
import { upsertPathKeyframe } from "@/animation/keyframes";
import { CONTROLLER_ID } from "@/attach/controller";
import { registerDefaultGraphics } from "@/graphics/definitions";
import { orbitCamera } from "@/model3d/render";
import { standModel } from "@/model3d/space";
import { model3dState } from "@/model3d/state";
import { coerceParamValue, getParamChannelLayout } from "@/params";
import { getElementParam } from "@/params/registry";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { rect, t } from "@/timeline/__tests__/compound-fixtures";
import { CANVAS_UNITS } from "./units";
import { CAMERA_3D_ID, type SceneCamera, sceneCamera, START_CAMERA } from "./camera";
import { arrowOf, asideDrag, AXES, endOn, floorDrag, moveDrag, ringOf, scaleDrag, sizeFor, turnDrag, turnsOf } from "./drags";
import { footOf } from "./floor";
import { aimedAt, cameraShape, framed, nearestTurn, orbited, panned, viewValues, zoomed, zoomedAt } from "./free-view";
import { snapPlace } from "./snap";
import { cameraOf, lightOf, objectsAt, outlineOf, outsideOf, sceneCameraAt, sceneObjects } from "./scene-objects";
import { axesOf, eyeOf, lengthOf, minus, project, rayAt, type Sight, turned, type Vec } from "./sight";
import { GROUND_3D_ID, LIGHT_3D_ID } from "./lights";

registerDefaultGraphics();

const canvas = { width: 1920, height: 1080 };
const pixel = CANVAS_UNITS / canvas.height;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const look = (orbit = 0, elevation = 0, roll = 0, more: Partial<SceneCamera> = {}): Sight =>
	({ canvas, camera: { ...START_CAMERA, orbit: radians(orbit), elevation: radians(elevation), roll: radians(roll), ...more } });
const sights: [string, Sight][] = [
	["the starting camera", look()],
	["one from the side and above", look(35, 25)],
	["one rolled, nearer, wider, looking elsewhere", look(-70, -20, 15, { distance: 2.5, fov: 70, target: { x: 120, y: -60, z: 40 } })],
];
const near = (one: Vec, other: Vec, by = 0.01) => expect(lengthOf(minus(one, other))).toBeLessThan(by);

const clip = (id: string, params: Record<string, unknown> = {}, more: object = {}) => ({ ...rect(id, 0, 5), params, ...more }) as unknown as TimelineElement;
const model = (id: string, params: Record<string, unknown> = {}) => clip(id, params, { type: "image", mediaId: "robot" });
/** One clip on each track, from the bottom one up. */
const tracksOf = (...elements: TimelineElement[]) => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [],
	overlay: [...elements].reverse().map((element) => ({ id: `t-${element.id}`, name: element.id, type: "graphic", hidden: false, elements: [element] }) as unknown as TimelineTrack),
}) as unknown as SceneTracks;
const objects = (sight: Sight, ...elements: TimelineElement[]) =>
	sceneObjects({ tracks: tracksOf(...elements), time: t(1), sight, mediaAssets: [], isModel: (id) => id === "robot" });

describe("where a camera sees the scene", () => {
	for (const [name, sight] of sights) test(`is where the 3D code draws it, with ${name}`, () => {
		const { orbit, elevation, roll, distance, fov, target } = sight.camera;
		const camera = orbitCamera({ orbit, elevation, roll, distance, fov, target: [target.x * pixel, -target.y * pixel, target.z * pixel] }, canvas.width / canvas.height);
		camera.updateMatrixWorld(true);
		for (const point of [[0, 0, 0], [300, -200, 150], [-500, 80, -700]]) {
			const ndc = new Vector3(point[0] * pixel, -point[1] * pixel, point[2] * pixel).project(camera);
			const seen = project(sight, point)!;
			expect(seen.x).toBeCloseTo(((ndc.x + 1) / 2) * canvas.width, 2);
			expect(seen.y).toBeCloseTo(((1 - ndc.y) / 2) * canvas.height, 2);
			// And the line under that spot goes through the point.
			const { from, toward } = rayAt(sight, seen);
			const far = lengthOf(minus(point, from));
			near(from.map((value, i) => value + toward[i] * far), point);
		}
	});

	test("nothing behind the camera is in the picture, and a shape half behind it is cut off there", () => {
		const sight = look();
		const behind = eyeOf(sight)[2] + 100;
		expect(project(sight, [0, 0, behind])).toBeNull();
		const wall = [[100, -50, -500], [100, -50, behind], [100, 50, behind], [100, 50, -500]];
		expect(outlineOf(sight, wall).length).toBe(4);
		expect(outlineOf(sight, wall).every(({ x }) => x > canvas.width / 2)).toBe(true);
		expect(outlineOf(sight, wall.map(([x, y]) => [x, y, behind]))).toEqual([]);
	});

	test("the camera of a moment is that of the topmost camera clip there", () => {
		const tracks = tracksOf(clip("cam", { cameraOrbit: 30, "transform.positionX": 50 }, { definitionId: CAMERA_3D_ID }), clip("late", { cameraOrbit: 60 }, { definitionId: CAMERA_3D_ID, startTime: t(2) }));
		expect(sceneCameraAt(tracks, t(1))).toMatchObject({ orbit: radians(30), target: { x: 50, y: 0, z: 0 } });
		expect(sceneCameraAt(tracks, t(3)).orbit).toBeCloseTo(radians(60), 6);
		expect(sceneCameraAt(tracksOf(clip("a")), t(1))).toEqual(START_CAMERA);
	});
});

describe("what stands in the scene", () => {
	test("a card has the corners it is drawn with, a model its box", () => {
		const [card, robot] = objects(look(), clip("card", { "transform.positionX": 100, "transform.positionZ": -50, "transform.rotate": 90, "transform.scaleX": 0.5 }), model("robot", { "transform.scaleX": 0.5, "transform.scaleY": 0.5 }));
		// A shape fills the height of the canvas; half as wide, and turned on its side.
		for (const [i, corner] of [[540, -270], [540, 270], [-540, 270], [-540, -270]].entries()) near(card.corners[i], [100 + corner[0], corner[1], -50]);
		// Fitted to the frame: 2 units large, half of that here.
		expect(Math.max(...robot.corners.map(([x]) => x))).toBeCloseTo(0.5 / pixel, 3);
		expect([card.kind, robot.kind]).toEqual(["card", "model"]);
	});

	test("its card turns as the 3D code turns it", () => {
		const turn = { rotate: 20, rotateX: -35, rotateY: 50 };
		const matrix = new Matrix4().makeRotationFromEuler(new Euler(radians(-turn.rotateX), radians(turn.rotateY), radians(-turn.rotate), "YXZ"));
		for (const way of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 2, -3]]) {
			const there = new Vector3(way[0], -way[1], way[2]).applyMatrix4(matrix);
			near(turned(way, turn), [there.x, -there.y, there.z], 1e-9);
		}
	});

	test("a card that faces the camera lies flat to it, whatever its turns are", () => {
		for (const [, sight] of sights) {
			const [{ axes }] = objects(sight, clip("card", { "transform.faceCamera": true, "transform.rotateY": 70 }));
			near(axes.toward, axesOf(sight.camera).toward, 1e-9);
			near(axes.right, axesOf(sight.camera).right, 1e-9);
		}
	});

	test("the nearest clip is picked first, a camera or a light never, and a model only where it is", () => {
		const sight = look();
		const middle = { x: canvas.width / 2, y: canvas.height / 2 };
		const shown = objects(sight,
			clip("near", { "transform.positionZ": 300, "transform.scaleX": 0.2, "transform.scaleY": 0.2 }), clip("far", { "transform.positionZ": -300 }), model("robot"),
			clip("cam", {}, { definitionId: CAMERA_3D_ID }), clip("lamp", {}, { definitionId: LIGHT_3D_ID }), clip("floor", {}, { definitionId: GROUND_3D_ID }));
		expect(shown.map(({ kind }) => kind)).toEqual(["card", "card", "model", "camera", "light", "ground"]);
		const at = (point: { x: number; y: number }, hit?: () => number | null) => objectsAt(sight, shown, point, hit).map(({ elementId }) => elementId);
		expect(at(middle)).toEqual(["near", "robot", "far"]);
		expect(at(middle, () => null)).toEqual(["near", "far"]);
		// A surface in front of the near card.
		expect(at(middle, () => 10)).toEqual(["robot", "near", "far"]);
		expect(at({ x: middle.x + 200, y: middle.y })).toEqual(["robot", "far"]);
		expect(at({ x: 5, y: 5 })).toEqual([]);
		// A raised arm is out of the box that is around the model at rest.
		expect(at({ x: 5, y: 5 }, () => 10)).toEqual(["robot"]);
		// A controller in front of them all shows nothing.
		expect(objectsAt(sight, objects(sight, clip("ctrl", { "transform.positionZ": 400 }, { definitionId: CONTROLLER_ID }), clip("far")), middle).map(({ elementId }) => elementId)).toEqual(["far"]);
	});

	test("text in 3D has a box around its letters, thick and turned as they are drawn, and is picked anywhere in it", () => {
		const before = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
		Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas });
		try {
			const place = { "transform.positionX": 100, "transform.positionY": -50, "transform.positionZ": 80, "transform.rotateY": 30, "transform.rotate": 10, "transform.scaleX": 1.5, "transform.scaleY": 2 };
			const title = (more: object) => clip("title", { content: "HALO", fontFamily: GlobalFonts.families[0]?.family ?? "sans-serif", fontSize: 10, ...place, ...more }, { type: "text" });
			const [flat] = objects(look(), title({}));
			const [solid] = objects(look(), title({ "text3d.enabled": true, "text3d.depth": 50, rotationX: 25, rotationY: -40, rotationZ: 15, modelScale: 1.2 }));
			expect([flat.corners.length, solid.corners.length, solid.kind]).toEqual([4, 8, "card"]);
			// A point of the letters, as the 3D code places it.
			const posed = new Group();
			posed.rotation.set(radians(25), radians(-40), radians(15));
			posed.scale.setScalar(1.2);
			const holder = standModel(posed, { state: model3dState({ modelPlacement: "file" }), place: { ...solid.place, x: 100, y: -50, z: 80 }, scale: solid.scale }, canvas, orbitCamera({ orbit: 0, elevation: 0, roll: 0, distance: 3.5, fov: 45, target: [0, 0, 0] }, 1));
			holder.updateMatrixWorld(true);
			const back = new Matrix4().compose(new Vector3(100 * pixel, 50 * pixel, 80 * pixel), holder.quaternion, new Vector3(1.5, 2, Math.sqrt(3))).invert();
			for (const [i, corner] of solid.corners.entries()) {
				// The flat clip's corner as a spot of the text itself.
				const own = new Vector3(flat.corners[i % 4][0] * pixel, -flat.corners[i % 4][1] * pixel, flat.corners[i % 4][2] * pixel).applyMatrix4(back);
				const there = posed.localToWorld(own.setZ((i < 4 ? 1 : -1) * 30 * pixel));
				near(corner, [there.x / pixel, -there.y / pixel, there.z / pixel], 0.05);
			}
			const middle = project(look(), solid.at)!;
			expect(objectsAt(look(), [solid], middle).map(({ elementId }) => elementId)).toEqual(["title"]);
			expect(objectsAt(look(), [solid], { x: 20, y: 20 })).toEqual([]);
			expect(turnsOf(solid).map(({ path }) => path)).toEqual(["transform.rotateX", "transform.rotateY", "transform.rotate"]);
			// As thick as the letters are at this moment, when their size has keyframes.
			const thick = (one: Pick<typeof solid, "corners">) => Math.hypot(...one.corners[0].map((value, i) => value - one.corners[4][i]));
			const settings = { content: "HALO", fontFamily: GlobalFonts.families[0]?.family ?? "sans-serif", fontSize: 10, "text3d.enabled": true, "text3d.depth": 50 };
			const param = getElementParam({ element: title({}), key: "fontSize" })!;
			const keys = upsertPathKeyframe({ animations: undefined, propertyPath: "fontSize", time: t(0), value: 20, channelLayout: getParamChannelLayout({ param }), coerceValue: ({ value }) => coerceParamValue({ param, value }) });
			const [still] = objects(look(), clip("title", settings, { type: "text" }));
			const [grown] = objects(look(), clip("title", settings, { type: "text", animations: keys }));
			expect(thick(grown)).toBeCloseTo(thick(still) * 2, 3);
		} finally {
			if (before) Object.defineProperty(globalThis, "OffscreenCanvas", before);
			else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
		}
	});

	test("of two clips in the same spot the one on the higher track is picked", () => {
		expect(objectsAt(look(), objects(look(), clip("under"), clip("over")), { x: 960, y: 540 }).map(({ elementId }) => elementId)).toEqual(["over", "under"]);
	});
});

describe("what a model stands on", () => {
	// Fitted to the frame, a model not read yet is 2 units large around its place.
	const half = 1 / pixel;
	const floor = (y: number) => clip("floor", { "transform.positionY": y }, { definitionId: GROUND_3D_ID });
	const foot = (hit: (() => number | null) | undefined, ...elements: TimelineElement[]) => { const [robot, ...others] = objects(look(), model("robot", { "transform.scaleX": 0.5, "transform.scaleY": 0.5, "transform.positionX": 30 }), ...elements); return footOf(robot, others, hit); };

	test("the ground, when its lowest point is about there", () => {
		near(foot(undefined, floor(half / 2))!, [30, half / 2, 0]);
		expect(foot(undefined, floor(half / 2 + half * 0.04))).not.toBeNull();
		expect(foot(undefined, floor(half / 2 + half * 0.1))).toBeNull();
		expect(foot(undefined, floor(0))).toBeNull();
		expect(foot(undefined)).toBeNull();
	});

	test("another model whose surface is right under it, not one that it only stands inside of", () => {
		const room = model("robot", { "transform.scaleX": 2, "transform.scaleY": 2 });
		const loose = half * 0.05;
		expect(foot(() => loose, room)).not.toBeNull();
		expect(foot(() => loose * 5, room)).toBeNull();
		expect(foot(() => null, room)).toBeNull();
		expect(foot(undefined, room)).toBeNull();
		// Next to it there is nothing to meet.
		expect(foot(() => loose, model("robot", { "transform.positionX": 5000 }))).toBeNull();
	});

	test("a flat clip does not stand: it goes as it does on a flat canvas", () => {
		const [card, ground] = objects(look(), clip("card"), floor(540));
		expect(footOf(card, [ground])).toBeNull();
	});
});

describe("dragging", () => {
	for (const [name, sight] of sights) test(`a place goes where the pointer does, with ${name}`, () => {
		const at = [80, -40, 60];
		const seen = (point: Vec) => project(sight, point)!;
		// Anywhere, as far from the camera as it was.
		const to = { x: seen(at).x + 150, y: seen(at).y - 90 };
		const moved = moveDrag(sight, at, seen(at))(to);
		expect(seen(moved)).toMatchObject({ x: expect.closeTo(to.x, 3), y: expect.closeTo(to.y, 3), near: expect.closeTo(seen(at).near, 6) });
		// Along one direction: only that number changes.
		for (const way of Object.values(AXES)) {
			if (endOn(sight, at, way) > 0.98) continue;
			const there = at.map((value, i) => value + way[i] * 120);
			near(moveDrag(sight, at, seen(at), way)(seen(there)), there, 0.1);
		}
	});

	test("an arrow can be taken where it is out of the model it starts in", () => {
		const body = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }];
		const feet = { x: 50, y: 190 };
		const over = { x: 50, y: -40 };
		const [[out, end], ...more] = outsideOf(body, feet, over);
		expect([end, more]).toEqual([over, []]);
		expect(Math.abs(out.y)).toBeLessThan(10);
		// One that starts under it can be taken there too.
		const parts = outsideOf(body, { x: 50, y: 300 }, over);
		expect(parts.map(([start, stop]) => [Math.round(start.y / 20), Math.round(stop.y / 20)])).toEqual([[15, 10], [0, -2]]);
		expect(outsideOf(body, feet, { x: 50, y: 60 })).toEqual([]);
		expect(outsideOf([], feet, over)).toEqual([[feet, over]]);
	});

	test("a direction that points at the camera does not move anything", () => {
		const sight = look();
		expect(endOn(sight, [0, 0, 0], AXES.z)).toBeCloseTo(1, 6);
		expect(moveDrag(sight, [0, 0, 0], { x: 960, y: 540 }, AXES.z)({ x: 1200, y: 300 })).toEqual([0, 0, 0]);
	});

	const onFloor: [string, Sight][] = [sights[1], ["one rolled, nearer, wider", look(-70, 30, 15, { distance: 2.5, fov: 70 })], ["one under the floor", look(20, -30)]];
	for (const [name, sight] of onFloor) test(`what stands on a floor goes along it with the pointer, with ${name}`, () => {
		const foot = [80, 260, 60];
		const start = project(sight, [80, 0, 60])!;
		const seen = project(sight, foot)!;
		const there = [-200, 260, 340];
		const to = project(sight, there)!;
		near(floorDrag(sight, foot, start)({ x: start.x + to.x - seen.x, y: start.y + to.y - seen.y }), there, 0.01);
	});

	test("over the end of the floor it stays on it, at most four times as far away", () => {
		const sight = look(0, 15);
		const foot = [0, 300, 0];
		const start = project(sight, foot)!;
		const drag = floorDrag(sight, foot, start);
		const far = drag({ x: start.x + 100, y: -5000 });
		expect(far[1]).toBe(300);
		expect(far[2]).toBeLessThan(0);
		expect(eyeOf(sight)[2] - far[2]).toBeLessThan(eyeOf(sight)[2] * 4.2);
		expect(far[0]).toBeGreaterThan(0);
	});

	test("on a floor seen from its side it only goes to the left and right", () => {
		const sight = look(0, 0, 10);
		const foot = [0, 40, 0];
		const start = project(sight, foot)!;
		const moved = floorDrag(sight, foot, start)({ x: start.x + 200, y: start.y - 30 });
		expect([moved[1], moved[2]]).toEqual([40, 0]);
		expect(Math.abs(moved[0] - 190)).toBeLessThan(5);
	});

	/** How something is turned: where its right, bottom and front go. */
	const spin = (axis: Vec, degrees: number) => (way: Vec): Vec => {
		// Clockwise along an axis in y-down directions is the usual turn about it, with the numbers as they are.
		const there = new Vector3(way[0], way[1], way[2]).applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(axis[0], axis[1], axis[2]).normalize(), radians(degrees)));
		return [there.x, there.y, there.z];
	};
	const ways = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

	test("each of a card's turns is about the axis its number turns it about", () => {
		const params = { "transform.rotate": 25, "transform.rotateX": 40, "transform.rotateY": -60 };
		const [card] = objects(look(), clip("card", params));
		const turns = turnsOf(card);
		expect(turns.map(({ path, value }) => [path, value])).toEqual([["transform.rotateX", 40], ["transform.rotateY", -60], ["transform.rotate", 25]]);
		for (const { path, value, axis } of turns) {
			const [after] = objects(look(), clip("card", { ...params, [path]: value + 12 }));
			near(spin(axis, 12)(card.axes.right), after.axes.right, 1e-6);
			near(spin(axis, 12)(card.axes.down), after.axes.down, 1e-6);
		}
		expect(turnsOf(objects(look(20), clip("card", { "transform.faceCamera": true }))[0]).map(({ path }) => path)).toEqual(["transform.rotate"]);
	});

	test("each of a model's turns is, also in a mirrored one", () => {
		const own = { rotationX: 30, rotationY: -50, rotationZ: 70 };
		for (const [scaleX, scaleY] of [[1, 1], [-0.5, 0.5], [1, -2], [-1, -1]]) {
			const place = { "transform.rotate": 15, "transform.scaleX": scaleX, "transform.scaleY": scaleY };
			// As the 3D code turns it: its own turn, mirrored, then the clip's.
			const matrix = (params: typeof own) => new Matrix4().makeRotationZ(radians(-15)).multiply(new Matrix4().makeScale(Math.sign(scaleX), Math.sign(scaleY), 1))
				.multiply(new Matrix4().makeRotationFromEuler(new Euler(radians(params.rotationX), radians(params.rotationY), radians(params.rotationZ))));
			const to = (params: typeof own, way: Vec) => { const there = new Vector3(way[0], way[1], way[2]).applyMatrix4(matrix(params)); return [there.x, -there.y, there.z]; };
			const [robot] = objects(look(), model("robot", { ...own, ...place }));
			for (const { path, value, axis } of turnsOf(robot)) for (const way of ways) near(spin(axis, 12)(to(own, way)), to({ ...own, [path]: value + 12 }, way), 1e-6);
		}
	});

	test("a model placed as in its file has its handles at its own point, and turns about its own directions there", () => {
		// The node is stored a quarter turn about y around, 2 units to the right and 1 up.
		const stored = new Matrix4().makeRotationY(radians(90)).setPosition(2, 1, 0);
		const frame = { corners: [[2, 1, 0]], origin: [2, 1, 0], axes: [[0, 0, -1], [0, 1, 0], [1, 0, 0]] };
		const own = { rotationX: 30, rotationY: -50, rotationZ: 70 };
		const at = (params: typeof own) => sceneObjects({ tracks: tracksOf(model("robot", { ...params, modelPlacement: "file", modelScale: 3, "transform.positionX": 100 })), time: t(1), sight: look(), mediaAssets: [], isModel: () => true, modelFrame: () => frame })[0];
		const robot = at(own);
		near(robot.pivot, [100 + 2 / pixel, -1 / pixel, 0]);
		expect([robot.at, robot.sizes]).toEqual([[100, 0, 0], [{ path: "modelScale", value: 3 }]]);
		const to = (params: typeof own, way: Vec) => {
			const there = new Vector3(way[0], way[1], way[2]).applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(radians(params.rotationX), radians(params.rotationY), radians(params.rotationZ)))).transformDirection(stored);
			return [there.x, -there.y, there.z];
		};
		for (const { path, value, axis } of turnsOf(robot)) for (const way of ways) near(spin(axis, 12)(to(own, way)), to({ ...own, [path]: value + 12 }, way), 1e-6);
	});

	for (const [name, sight] of sights) test(`a ring turns by as much as the pointer goes along it, with ${name}`, () => {
		const at = [40, 20, 0];
		const radius = sizeFor(sight, at, 90);
		for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.6, 0, 0.8]]) {
			const ring = ringOf(at, axis, radius, 360).map((point) => project(sight, point)!);
			expect(Math.max(...ring.map(({ x, y }) => Math.hypot(x - project(sight, at)!.x, y - project(sight, at)!.y)))).toBeGreaterThan(80);
			// Taken where it is nearest to the camera.
			const start = ring.reduce((best, { near: size }, i) => (size > ring[best].near ? i : best), 0);
			const drag = turnDrag(sight, at, axis, radius, ring[start]);
			expect(drag(ring[start])).toBeCloseTo(0, 6);
			expect(Math.abs(drag(ring[(start + 8) % 360]) - 8)).toBeLessThan(1);
			expect(Math.abs(drag(ring[(start + 352) % 360]) + 8)).toBeLessThan(1);
		}
	});

	test("turns add up past a full one", () => {
		const sight = look();
		const ring = ringOf([0, 0, 0], AXES.z, 100, 36).map((point) => project(sight, point)!);
		const drag = turnDrag(sight, [0, 0, 0], AXES.z, 100, ring[0]);
		let turn = 0;
		for (let i = 1; i <= 45; i++) turn = drag(ring[i % 36]);
		expect(turn).toBeCloseTo(450, 6);
		// Clockwise in the picture.
		expect(ring[9].y > ring[0].y || ring[9].x < ring[0].x).toBe(true);
	});

	test("away from the middle is larger, and never mirrored", () => {
		const sight = look(20, 10);
		const { x, y } = project(sight, [50, 50, 0])!;
		const drag = scaleDrag(sight, [50, 50, 0], { x: x + 100, y: y + 50 });
		expect([drag({ x: x + 200, y: y + 100 }), drag({ x: x + 50, y: y + 25 }), drag({ x: x - 100, y })]).toEqual([expect.closeTo(2, 6), expect.closeTo(0.5, 6), 0]);
	});
});

describe("looking around", () => {
	for (const [name, sight] of sights) test(`a drag takes the spot under the pointer along, with ${name}`, () => {
		const from = { x: 700, y: 400 };
		const to = { x: 900, y: 650 };
		const { camera } = sight;
		const ray = rayAt(sight, from);
		const { toward } = axesOf(camera);
		const far = camera.distance / pixel / -(ray.toward[0] * toward[0] + ray.toward[1] * toward[1] + ray.toward[2] * toward[2]);
		const spot = ray.from.map((value, i) => value + ray.toward[i] * far);
		expect(project({ camera: panned(sight, from, to), canvas }, spot)).toMatchObject({ x: expect.closeTo(to.x, 2), y: expect.closeTo(to.y, 2) });
	});

	test("going around keeps what it looks at; what is in front goes with the pointer", () => {
		const sight = look(10, 10);
		const front = [0, 0, 300];
		const after = { camera: orbited(sight.camera, 100, 60, canvas.height), canvas };
		expect(after.camera.target).toEqual(sight.camera.target);
		expect(project(after, front)!.x).toBeGreaterThan(project(sight, front)!.x);
		expect(project(after, front)!.y).toBeGreaterThan(project(sight, front)!.y);
		expect(orbited(sight.camera, 0, 5000, canvas.height).elevation).toBeCloseTo(radians(89), 6);
	});

	test("everything fits when it is framed, also on a tall canvas", () => {
		const corners = [[-400, 300, 200], [900, -200, -600], [100, 100, 0]];
		for (const size of [canvas, { width: 1080, height: 1920 }]) for (const [, { camera }] of sights) {
			const view = { camera: framed({ camera, canvas: size }, corners), canvas: size };
			expect([view.camera.orbit, view.camera.elevation]).toEqual([camera.orbit, camera.elevation]);
			for (const corner of corners) {
				const { x, y } = project(view, corner)!;
				expect(x > 0 && x < size.width && y > 0 && y < size.height).toBe(true);
			}
		}
		expect(zoomed(look().camera, 0.5).distance).toBeCloseTo(1.75, 6);
	});

	test("a camera clip given the view sees the same", () => {
		for (const [, { camera }] of sights) {
			const values = viewValues(camera, 5);
			const params = Object.fromEntries(Object.entries(values).map(([path, value]) => [path.replace("params.", ""), value]));
			const back = sceneCamera(params, { position: { x: values["transform.positionX"], y: values["transform.positionY"] }, rotate: 5 }, values["transform.positionZ"]);
			for (const key of ["orbit", "elevation", "roll", "distance", "fov"] as const) expect(back[key]).toBeCloseTo(camera[key], 3);
			expect(back.target).toEqual(camera.target);
		}
	});

	test("a camera is shown by the picture it takes: from its own place that fills the canvas", () => {
		for (const [, sight] of sights) {
			const { corners } = cameraShape(sight);
			expect(corners.map((corner) => project(sight, corner)!).map(({ x, y }) => [Math.round(x) + 0, Math.round(y) + 0])).toEqual([[0, 0], [1920, 0], [1920, 1080], [0, 1080]]);
		}
	});
});

describe("arrows and catching", () => {
	test("an arrow ends where its direction goes, and one at the camera is drawn and dragged aside", () => {
		const sight = look(35, 25);
		const at = [40, 20, 0];
		const right = arrowOf(sight, at, AXES.x, 80)!;
		expect(right.aside).toBeUndefined();
		expect(right.tip).toEqual(project(sight, [40 + 80 / project(sight, at)!.near, 20, 0])!);
		const front = look();
		const middle = project(front, [0, 0, 0])!;
		const { tip, aside } = arrowOf(front, [0, 0, 0], AXES.z, 80)!;
		expect([tip.x < middle.x, tip.y > middle.y]).toEqual([true, true]);
		expect(Math.hypot(tip.x - middle.x, tip.y - middle.y)).toBeCloseTo(80, 6);
		const drag = asideDrag(front, [0, 0, 0], middle, AXES.z, aside!);
		expect(drag(tip)[2]).toBeCloseTo(80 / middle.near, 6);
		expect(drag({ x: middle.x + 30, y: middle.y + 30 })[2]).toBeCloseTo(0, 6);
		expect(arrowOf(front, [0, 0, eyeOf(front)[2] + 10], AXES.x, 80)).toBeNull();
	});

	test("a moved clip catches on the middle of the scene and stands on the ground, only where it moved", () => {
		const base = { sight: look(), from: [300, 200, 5], pixels: 8 };
		expect(snapPlace({ ...base, to: [4, 200, 5] })).toMatchObject({ place: [0, 200, 5], lines: [[[0, -340, 5], [0, 740, 5]]] });
		expect(snapPlace({ ...base, to: [60, 200, 5] })).toEqual({ place: [60, 200, 5], lines: [] });
		const onGround = snapPlace({ ...base, to: [300, 254, 5], ground: 300, below: 50 });
		expect(onGround.place).toEqual([300, 250, 5]);
		expect(onGround.lines[0][0][1]).toBe(300);
	});
});

describe("the free view's own moves", () => {
	test("what is under the pointer stays there while it zooms, and goes with two fingers", () => {
		for (const [, sight] of sights) {
			const from = { x: 500, y: 300 };
			const ray = rayAt(sight, from);
			const { toward } = axesOf(sight.camera);
			const target = [sight.camera.target.x, sight.camera.target.y, sight.camera.target.z];
			const depth = (minus(target, ray.from).reduce((sum, value, i) => sum + value * toward[i], 0)) / ray.toward.reduce((sum, value, i) => sum + value * toward[i], 0);
			const spot = ray.from.map((value, i) => value + ray.toward[i] * depth);
			const to = { x: 700, y: 420 };
			const seen = project({ canvas, camera: zoomedAt(sight, 0.5, from, to) }, spot)!;
			expect(seen.x).toBeCloseTo(to.x, 3);
			expect(seen.y).toBeCloseTo(to.y, 3);
		}
	});

	test("a camera looks at another point from the same place", () => {
		const sight = look(35, 25, 10);
		const camera = aimedAt(sight, [200, -100, 60]);
		near(eyeOf({ canvas, camera }), eyeOf(sight), 0.1);
		const middle = project({ canvas, camera }, [200, -100, 60])!;
		expect([middle.x, middle.y].map(Math.round)).toEqual([960, 540]);
		expect(camera.roll).toBe(sight.camera.roll);
		expect([nearestTurn(-170, 175), nearestTurn(10, 0), nearestTurn(0, 720)]).toEqual([190, 10, 720]);
	});

	test("a camera and a light are read by themselves", () => {
		const cam = clip("cam", { cameraOrbit: 30 }, { definitionId: CAMERA_3D_ID });
		expect(cameraOf({ element: cam }, t(1)).orbit).toBeCloseTo(radians(30), 6);
		const [light] = objects(look(), clip("lamp", { lightKind: "spot", lightTargetX: 40 }, { definitionId: LIGHT_3D_ID }));
		expect(lightOf(light, t(1))).toMatchObject({ kind: "spot", target: { x: 40 } });
		expect(lightOf({ ...light, kind: "card" }, t(1))).toBeNull();
	});
});
