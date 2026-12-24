import { describe, expect, test } from "bun:test";
import { AmbientLight, BoxGeometry, DirectionalLight, Group, type Light, Mesh, Object3D, PointLight, SpotLight, Vector3 } from "three";
import { type FileLamp, fitLamps, lightWithFiles } from "./file-lights";
import { modelCopy, poseModel, type PreparedModel, prepareModel } from "./render";
import { model3dState } from "./state";

/** A lamp as a GLB file has it: in a node, shining down the node's -z. */
function shining(light: DirectionalLight | SpotLight, along: [number, number, number] = [0, 0, -1]) {
	const node = new Object3D();
	light.position.set(0, 0, 0);
	light.target.position.set(0, 0, -1);
	light.add(light.target);
	node.add(light);
	node.quaternion.setFromUnitVectors(new Vector3(0, 0, -1), new Vector3(...along).normalize());
	return node;
}
const at = (light: Light, ...place: [number, number, number]) => { light.position.set(...place); return light; };
const file = (...lamps: Object3D[]) => prepareModel(new Group().add(new Mesh(new BoxGeometry()), ...lamps));
const sun = (color = "#ffffff", strength = 2, along: [number, number, number] = [1, -2, -1]) => shining(new DirectionalLight(color, strength), along);

type Clip = { model: PreparedModel; params?: Record<string, number | string>; turn?: number; x?: number };
/** The clips in a scene, and for each the lamps of its file that light it. */
function lit(clips: Clip[]) {
	const scene = new Group();
	const lamps: FileLamp[] = [];
	for (const [clip, { model, params = {}, turn = 0, x = 0 }] of clips.entries()) {
		const holder = new Group();
		holder.position.x = x;
		holder.rotation.y = turn;
		holder.add(poseModel(model, model3dState(params)));
		scene.add(holder);
		holder.traverse((part) => { if ((part as Light).isLight) lamps.push({ light: part as Light, clip, model }); });
	}
	scene.updateMatrixWorld(true);
	const restore = lightWithFiles(lamps);
	const on = clips.map((_, clip) => lamps.filter((lamp) => lamp.clip === clip).map(({ light }) => light.layers.mask !== 0));
	return { on, lamps, restore };
}

describe("the lamps in the files of a 3D scene's models", () => {
	test("a sun that several files bring lights the scene once", () => {
		expect(lit([{ model: file(sun()) }, { model: file(sun()), x: 3 }, { model: file(sun()), x: -2 }]).on).toEqual([[true], [false], [false]]);
	});

	test("other suns, and two equal ones in one file, all count", () => {
		expect(lit([{ model: file(sun()) }, { model: file(sun("#ff8800")) }, { model: file(sun("#ffffff", 1)) }, { model: file(sun("#ffffff", 2, [-1, -2, -1])) }]).on)
			.toEqual([[true], [true], [true], [true]]);
		expect(lit([{ model: file(sun(), sun()) }, { model: file(sun(), sun()) }]).on).toEqual([[true, true], [false, false]]);
	});

	test("a turned clip still brings the same sun, and the one that stands as in its file counts", () => {
		expect(lit([{ model: file(sun()), turn: 1 }, { model: file(sun()) }]).on).toEqual([[false], [true]]);
		expect(lit([{ model: file(sun()), params: { rotationY: 40 } }, { model: file(sun()) }]).on).toEqual([[false], [true]]);
		expect(lit([{ model: file(sun()), params: { rotationY: 40, modelPlacement: "file" } }, { model: file(sun()) }]).on).toEqual([[false], [true]]);
	});

	test("a bulb or a spot light is the same only where it is in the same place", () => {
		const bulb = () => file(at(new PointLight("#ffffff", 5), 0, 0.5, 0));
		expect(lit([{ model: bulb() }, { model: bulb() }]).on).toEqual([[true], [false]]);
		expect(lit([{ model: bulb() }, { model: bulb(), x: 2 }]).on).toEqual([[true], [true]]);
		const spot = (angle = 0.5) => file(shining(new SpotLight("#ffffff", 5, 0, angle)));
		expect(lit([{ model: spot() }, { model: spot() }, { model: spot(0.7) }, { model: spot(), turn: 1 }]).on).toEqual([[true], [false], [true], [true]]);
	});

	test("ambient light counts once too, and no lamp is taken for one of another kind", () => {
		expect(lit([{ model: file(new AmbientLight("#ffffff", 2)) }, { model: file(new AmbientLight("#ffffff", 2)) }, { model: file(sun()) }]).on).toEqual([[true], [false], [true]]);
	});

	test("what counts lights every part of the picture, and after it the models are as before", () => {
		const { lamps, restore } = lit([{ model: file(sun()) }, { model: file(sun()) }]);
		for (const layer of [0, 1, 3]) expect(lamps[0].light.layers.isEnabled(layer)).toBe(true);
		restore();
		for (const { light } of lamps) expect(light.layers.mask).toBe(1);
	});

	test("a second clip of one model brings a lamp that shines as its own clip is turned", () => {
		const model = file(sun());
		const copy = modelCopy(model, 1);
		const { on, lamps } = lit([{ model }, { model: copy, turn: Math.PI }]);
		expect(on).toEqual([[true], [false]]);
		const shines = lamps.map(({ light }) => {
			const { target } = light as DirectionalLight;
			return target.getWorldPosition(new Vector3()).sub(light.getWorldPosition(new Vector3())).normalize();
		});
		expect(shines[1].x).toBeCloseTo(-shines[0].x, 5);
		expect(shines[1].y).toBeCloseTo(shines[0].y, 5);
		expect(shines[1].z).toBeCloseTo(-shines[0].z, 5);
	});
});

test("a lamp of a building lights as many blocks around it at every size, another file's stays as it is", () => {
	const lamp = new PointLight("#ffaa55", 40, 16), other = new PointLight("#ffffff", 40, 16), holder = new Group().add(lamp, other);
	lamp.userData.perBlock = true;
	const lights = (scale: number) => { holder.scale.setScalar(scale); fitLamps(holder); return [lamp, other].map(({ intensity, distance }) => [intensity, distance]); };
	expect(lights(1)).toEqual([[40, 16], [40, 16]]);
	const [[intensity, distance], still] = lights(0.1);
	expect(intensity).toBeCloseTo(0.4, 6);
	expect(distance).toBeCloseTo(1.6, 6);
	expect(still).toEqual([40, 16]);
	// Not a little smaller again on each picture.
	expect(lights(1)[0].map((each) => Math.round(each * 1e6) / 1e6)).toEqual([40, 16]);
});
