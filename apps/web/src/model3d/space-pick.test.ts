import { describe, expect, test } from "bun:test";
import { AnimationClip, Bone, BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Line, LineBasicMaterial, Mesh, MeshStandardMaterial, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3, VectorKeyframeTrack } from "three";
import { unitsPerPixel } from "@/space3d/units";
import { prepareModel } from "./render";
import { modelDistance, modelFrame } from "./space-pick";
import { model3dState } from "./state";

/** Two posts with a gap between them, 4 wide and 1 high and deep in all. */
function gate() {
	const root = new Group();
	for (const x of [-1.5, 1.5]) {
		const post = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
		post.position.x = x;
		root.add(post);
	}
	return prepareModel(root);
}
const canvas = { width: 1920, height: 1080 };
const unit = unitsPerPixel(canvas.height);
const place = { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, faceCamera: false };
const distance = (x: number, y: number, params = {}, where: Partial<typeof place> = {}, scale = { x: 1, y: 1 }) =>
	modelDistance({ model: gate(), canvas, seconds: 0, state: model3dState(params), place: { ...place, ...where }, scale, ray: { from: [x / unit, y / unit, 1000], toward: [0, 0, -1] } });

describe("a model under the pointer", () => {
	test("is met at its surface, and not where it has a gap", () => {
		// Fitted to the frame the gate is 2 units wide: posts half a unit wide and deep.
		expect(distance(0.75, 0)).toBeCloseTo(1000 - 0.25 / unit, 2);
		expect(distance(0, 0)).toBeNull();
		expect(distance(0.75, 0.5)).toBeNull();
	});

	test("is where its clip is, as large and turned as it is", () => {
		expect(distance(0.75 + 100 * unit, 50 * unit, {}, { x: 100, y: 50, z: -200 })).toBeCloseTo(1200 - 0.25 / unit, 2);
		expect(distance(1.5, 0, {}, {}, { x: 2, y: 2 })).toBeCloseTo(1000 - 0.5 / unit, 2);
		// On its side a post is above the middle.
		expect(distance(0, -0.75, {}, { rotate: 90 })).not.toBeNull();
		expect(distance(0, -0.75, { rotationZ: 90 })).not.toBeNull();
		expect(distance(0.75, 0, { rotationZ: 90 })).toBeNull();
	});

	test("made of lines is met near one of them only", () => {
		const root = new Group();
		root.add(new Line(new BufferGeometry().setFromPoints([new Vector3(-50, 0, 0), new Vector3(50, 0, 0)]), new LineBasicMaterial()));
		const line = prepareModel(root);
		const meets = (pixels: number) => modelDistance({ model: line, canvas, seconds: 0, state: model3dState({}), place, scale: { x: 1, y: 1 }, ray: { from: [0, pixels, 1000], toward: [0, 0, -1] } }) !== null;
		expect([meets(0), meets(6), meets(-6), meets(20)]).toEqual([true, true, true, false]);
	});

	test("with bones is met where its pose has it now, and is drawn wherever they move it", () => {
		const shape = new BoxGeometry();
		const corners = shape.getAttribute("position").count;
		shape.setAttribute("skinIndex", new Uint16BufferAttribute(new Uint16Array(corners * 4), 4));
		shape.setAttribute("skinWeight", new Float32BufferAttribute(Array.from({ length: corners }, () => [1, 0, 0, 0]).flat(), 4));
		const skin = new SkinnedMesh(shape, new MeshStandardMaterial());
		const bone = new Bone();
		bone.name = "bone";
		skin.add(bone);
		skin.bind(new Skeleton([bone]));
		const root = new Group();
		root.add(skin);
		const model = prepareModel(root, [], (node) => node === bone);
		const at = (x: number, params = {}) => modelDistance({ model, canvas, seconds: 0, state: model3dState(params), place, scale: { x: 1, y: 1 }, ray: { from: [x / unit, 0, 1000], toward: [0, 0, -1] } });
		expect([at(0) !== null, at(6)]).toEqual([true, null]);
		const away = { "part.bone.positionX": 3 };
		expect([at(0, away), at(6, away) !== null]).toEqual([null, true]);
		expect(skin.frustumCulled).toBe(false);
	});

	test("has a box that turns with it", () => {
		const size = (params = {}) => { const { corners } = modelFrame(gate(), params)!; return [0, 1, 2].map((i) => Math.max(...corners.map((corner) => corner[i])) - Math.min(...corners.map((corner) => corner[i]))); };
		expect(size().map((value) => Math.round(value * 1e6) / 1e6)).toEqual([2, 0.5, 0.5]);
		expect(size({ rotationY: 90, modelScale: 2 }).map((value) => Math.round(value * 1e6) / 1e6)).toEqual([1, 1, 4]);
		expect(size({ modelPlacement: "file" }).map((value) => Math.round(value * 1e6) / 1e6)).toEqual([4, 1, 1]);
	});

	test("placed as in its file, turns about its own node there, in the directions that has", () => {
		const root = new Group();
		const post = new Mesh(new BoxGeometry(1, 2, 1), new MeshStandardMaterial());
		post.name = "post";
		post.position.set(5, 1, -3);
		post.rotation.y = Math.PI / 2;
		root.add(post);
		const model = prepareModel(root, [new AnimationClip("slide", 2, [new VectorKeyframeTrack("post.position", [0, 2], [5, 1, -3, 9, 1, -3])])]);
		const round = (values: number[]) => values.map((value) => Math.round(value * 1e6) / 1e6 + 0);
		const turned = { modelPlacement: "file", rotationX: 30, rotationY: 40, modelScale: 2 };
		const { origin, axes } = modelFrame(model, turned)!;
		expect([round(origin), axes.map(round)]).toEqual([[5, 1, -3], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]]);
		expect(round(modelFrame(model, { ...turned, modelAnimation: "play" }, 1)!.origin)).toEqual([7, 1, -3]);
		// Fitted to the frame it turns about its middle.
		expect(modelFrame(model, { rotationY: 40 })).toMatchObject({ origin: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] });
	});
});
