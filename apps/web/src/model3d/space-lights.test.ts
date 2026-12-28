import { describe, expect, test } from "bun:test";
import { Bone, BoxGeometry, DirectionalLight, Float32BufferAttribute, Group, InstancedMesh, type Light, Mesh, MeshDepthMaterial, MeshStandardMaterial, type Object3D, OrthographicCamera, PerspectiveCamera, PointLight, Scene, ShaderLib, Skeleton, SkinnedMesh, SpotLight, Uint16BufferAttribute, Vector3 } from "three";
import { lightsOf, type ScenePoint, sceneGround, sceneLight } from "@/space3d/lights";
import { CANVAS_UNITS } from "@/space3d/units";
import { addSpaceLights, directionalFit, type Extent, fadedCaster, lampFit, meshExtents, releaseSpaceLights, softEdge, spaceGround, topOf } from "./space-lights";

const point = (x: number, y: number, z: number, radius = 0): Extent => ({ center: new Vector3(x, y, z), radius });
/** The corners of a box around a point. */
const box = (x: number, y: number, z: number, [w, h, d]: [number, number, number]) => [-0.5, 0.5].flatMap((a) => [-0.5, 0.5].flatMap((b) => [-0.5, 0.5].map((c) => point(x + a * w, y + b * h, z + c * d))));
const cube = (x: number, y: number, z: number) => [box(x, y, z, [1, 1, 1])];

describe("where a shadow caster is", () => {
	test("the corners of a mesh's box, moved with it", () => {
		const mesh = new Mesh(new BoxGeometry(2, 2, 2));
		mesh.position.set(10, 0, 0);
		new Group().add(mesh).updateMatrixWorld(true);
		const xs = meshExtents(mesh).map(({ center }) => center.x);
		expect([Math.min(...xs), Math.max(...xs), xs.length]).toEqual([9, 11, 8]);
		expect(meshExtents(new Group())).toEqual([]);
		// Nothing to show: no place either.
		expect(meshExtents(new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 0))).toEqual([]);
	});

	test("a thick part reaches as high as its top, where it is wet and mirrors, not its middle", () => {
		const slab = new Mesh(new BoxGeometry(4, 0.6, 2));
		slab.position.set(1, 2, 0);
		const tipped = new Mesh(new BoxGeometry(2, 0.5, 2));
		tipped.rotation.z = Math.PI / 2;
		new Group().add(slab, tipped).updateMatrixWorld(true);
		expect(topOf(slab)).toBeCloseTo(2.3, 5);
		expect(topOf(tipped)).toBeCloseTo(1, 5);
		expect(topOf(new Group())).toBe(-Infinity);
	});

	test("the bones of a mesh that a skeleton moves, not where it was stored", () => {
		const shape = new BoxGeometry();
		const corners = shape.getAttribute("position").count;
		shape.setAttribute("skinIndex", new Uint16BufferAttribute(new Uint16Array(corners * 4), 4));
		shape.setAttribute("skinWeight", new Float32BufferAttribute(Array.from({ length: corners }, () => [1, 0, 0, 0]).flat(), 4));
		const skin = new SkinnedMesh(shape);
		const bone = new Bone();
		skin.add(bone);
		skin.bind(new Skeleton([bone]));
		bone.position.set(0, 7, 0);
		skin.updateMatrixWorld(true);
		const [at] = meshExtents(skin);
		expect(at.center.y).toBe(7);
		expect(at.radius).toBeGreaterThan(0);
	});
});

describe("what a directional light with shadows sees", () => {
	const fit = (casters: Extent[][], more: Partial<Parameters<typeof directionalFit>[0]> = {}) =>
		directionalFit({ direction: new Vector3(3, 4, 5).normalize(), casters, takers: [], groundY: null, softness: 0, ...more });
	/** Where a point is in the light's view: within -1..1 is inside. */
	const seen = ({ position, half, far }: ReturnType<typeof directionalFit>, at: Vector3, direction = new Vector3(3, 4, 5).normalize()) => {
		const camera = new OrthographicCamera(-half, half, half, -half, 0, far);
		camera.position.copy(position);
		camera.lookAt(position.clone().sub(direction));
		camera.updateMatrixWorld();
		return at.clone().project(camera);
	};
	const inside = (at: Vector3) => Math.max(Math.abs(at.x), Math.abs(at.y), Math.abs(at.z)) <= 1 + 1e-9;

	test("everything that casts one, and no more than it must", () => {
		const casters = [...cube(0, 0, 0), ...cube(4, 1, -2)];
		const view = fit(casters);
		for (const { center } of casters.flat()) expect(inside(seen(view, center))).toBe(true);
		expect(view.half).toBeLessThan(6);
		expect(fit(cube(0, 0, 0)).half).toBeLessThan(1.2);
	});

	test("as far as the ground and the things its shadow can fall on", () => {
		const casters = cube(0, 0, 0);
		const direction = new Vector3(3, 4, 5).normalize();
		const onGround = fit(casters, { groundY: -10 });
		// The shadow of the cube's top corner, on the ground.
		const top = new Vector3(0.5, 0.5, 0.5);
		expect(inside(seen(onGround, top.clone().addScaledVector(direction, -10.5 / direction.y)))).toBe(true);
		expect(onGround.far).toBeGreaterThan(fit(casters).far);
		const behind = new Vector3().addScaledVector(direction, -30);
		expect(inside(seen(fit(casters, { takers: [[{ center: behind, radius: 1 }]] }), behind))).toBe(true);
		// A light along the ground has no end to its shadows, but the map has.
		expect(fit(casters, { direction: new Vector3(1, 0, 0), groundY: -10 }).far).toBeLessThan(1000);
		expect(fit(casters, { direction: new Vector3(0, 1, 0), groundY: -10 }).far).toBeGreaterThan(10);
	});

	test("the same while what casts it moves by less than a texel", () => {
		const [a, b] = [fit(cube(0, 0, 0)), fit(cube(0.0001, 0, 0))];
		expect(b.half).toBe(a.half);
		expect(b.position.distanceTo(a.position)).toBeLessThan(0.001);
	});
});

describe("how soft a shadow's edge is", () => {
	test("is as wide as asked, on a map whose texels are not too fine for it", () => {
		const sizes = [2048, 1024, 512, 256];
		expect(softEdge(0, 2, sizes)).toEqual({ size: 2048, radius: 0 });
		expect(softEdge(0.0048, 2, sizes).size).toBe(2048);
		const soft = softEdge(0.0075, 2, sizes);
		expect(soft.size).toBe(1024);
		// To each side of it, in texels that are 2 / 1024 wide.
		expect((2 * soft.radius * 2) / soft.size).toBeCloseTo(0.0075, 9);
		expect(softEdge(10, 2, sizes)).toEqual({ size: 256, radius: 8 });
	});
});

describe("what a spot or point light with shadows sees", () => {
	const from = new Vector3(0, 5, 0);
	const down = new Vector3(0, -1, 0);
	test("from before the nearest caster to the ground under the furthest", () => {
		const fit = lampFit({ from, along: down, casters: cube(0, 0, 0), takers: [], groundY: -3 })!;
		expect(fit.near).toBeLessThan(4.5);
		expect(fit.near).toBeGreaterThan(3);
		expect(fit.far).toBeGreaterThan(8);
		expect(fit.middle).toBeCloseTo(5, 6);
	});

	test("every way for a point light, whose maps measure along the sides of a cube", () => {
		const fit = lampFit({ from, along: null, casters: cube(0, 0, 0), takers: [[point(0, 5, 40)]], groundY: null })!;
		expect(fit.near).toBeLessThan(4.5 / Math.sqrt(3));
		expect(fit.far).toBeGreaterThan(40);
	});

	test("nothing when all of them are behind it", () => {
		expect(lampFit({ from, along: down, casters: [[point(0, 9, 0)]], takers: [], groundY: null })).toBeNull();
	});

	test("a wall it is beside and a room it is in, whose corners are all far away", () => {
		const wall = box(1, 0, 0, [0.1, 40, 40]);
		expect(lampFit({ from, along: null, casters: [wall], takers: [], groundY: null })!.near).toBeLessThan(0.95);
		expect(lampFit({ from, along: down, casters: [wall], takers: [], groundY: null })!.near).toBeLessThan(0.1);
		expect(lampFit({ from, along: null, casters: [box(0, 5, 0, [20, 20, 20])], takers: [], groundY: null })!.near).toBeLessThan(0.1);
	});

	test("from any distance, also from very far or from the middle of what casts it", () => {
		const far = lampFit({ from: new Vector3(0, 900, 0), along: down, casters: cube(0, 0, 0), takers: [], groundY: -1 })!;
		expect(far.near).toBeLessThan(899.5);
		expect(far.far).toBeGreaterThan(901);
		const within = lampFit({ from: new Vector3(), along: null, casters: [[point(0, 0, 0, 0.2)]], takers: [], groundY: null })!;
		for (const value of Object.values(within)) expect(Number.isFinite(value)).toBe(true);
		expect(within.middle).toBeGreaterThanOrEqual(within.near);
	});
});

describe("the lights in the scene", () => {
	const add = (clips: object[], { casters = cube(0, 0, 0), ground = null as ReturnType<typeof sceneGround> | null, from = { x: 0, y: -500, z: 500 } as ScenePoint } = {}) => {
		const scene = new Scene();
		const shadows = addSpaceLights({ scene, lights: lightsOf(clips.map((params) => sceneLight(params as never, from, 1)), ground), casters, takers: [], groundY: ground && -1, unit: 0.01 });
		return { shadows, lights: scene.children.filter((child: Object3D): child is Light => "isLight" in child) };
	};

	test("light every render of the picture, each kind where and as strong as its clip says", () => {
		const { shadows, lights } = add([{ lightColor: "#ff0000", lightIntensity: 3 }, { lightKind: "point", lightIntensity: 1 }, { lightKind: "spot", lightIntensity: 1, lightAngle: 60, lightEdge: 0.4, lightTargetY: 100 }, { lightKind: "ambient", lightIntensity: 0.2 }]);
		expect(shadows).toBe(false);
		expect(lights.map(({ type, castShadow }) => [type, castShadow])).toEqual([["AmbientLight", false], ["DirectionalLight", false], ["PointLight", false], ["SpotLight", false]]);
		for (const light of lights) expect(light.layers.mask).toBe(-1);
		const [ambient, sun, lamp, spot] = lights as [Light, DirectionalLight, PointLight, SpotLight];
		expect([ambient.intensity, sun.intensity, sun.color.getHexString()]).toEqual([0.2, 3, "ff0000"]);
		// As strong as the sun's light at one canvas height.
		expect(lamp.intensity / CANVAS_UNITS ** lamp.decay).toBeCloseTo(1, 9);
		expect(lamp.position.toArray()).toEqual([0, 5, 5]);
		expect(spot.angle).toBeCloseTo(Math.PI / 6, 9);
		expect(spot.penumbra).toBe(0.4);
		const shines = spot.target.position.clone().sub(spot.position).normalize();
		expect(shines.angleTo(new Vector3(0, -6, -5))).toBeCloseTo(0, 6);
	});

	test("keep their shadow maps from one picture to the next, and cast none when nothing does", () => {
		const clip = { lightShadow: true, shadowOpacity: 0.7 };
		const [first, second] = [add([clip]), add([clip])];
		expect(first.shadows).toBe(true);
		expect(second.lights[1]).toBe(first.lights[1]);
		expect((first.lights[1] as DirectionalLight).shadow.intensity).toBe(0.7);
		expect(add([clip, clip]).lights[2]).not.toBe(first.lights[1]);
		expect(add([clip], { casters: [] })).toMatchObject({ shadows: false });
		releaseSpaceLights();
		expect(add([clip]).lights[1]).not.toBe(first.lights[1]);
	});

	test("the starting light casts a shadow on a ground", () => {
		expect(add([]).shadows).toBe(false);
		expect(add([], { ground: sceneGround({}, { x: 0, y: 100, z: 0 }, 1) }).shadows).toBe(true);
	});

	test("a spot light's shadow is seen through its cone", () => {
		const [, spot] = add([{ lightKind: "spot", lightShadow: true, lightAngle: 50 }]).lights as [Light, SpotLight];
		const { fov, near, far } = spot.shadow.camera as PerspectiveCamera;
		expect(fov).toBeCloseTo(50, 6);
		expect(near).toBeGreaterThan(0);
		expect(far).toBeGreaterThan(near);
		expect(spot.shadow.bias).toBeLessThan(0);
	});
});

test("the shadow of a fading model is drawn with what is left of it, its own for each model", () => {
	const own = new MeshStandardMaterial();
	const depth = fadedCaster(own, 0, 0.3);
	expect(depth).toBeInstanceOf(MeshDepthMaterial);
	expect(fadedCaster(own, 0, 0.6)).toBe(depth);
	expect(depth.opacity).toBe(0.6);
	expect(fadedCaster(own, 1, 0.2)).not.toBe(depth);
	const shader = { ...ShaderLib.depth };
	depth.onBeforeCompile(shader as never, undefined as never);
	expect(shader.fragmentShader).toContain("discard");
	let disposed = 0;
	depth.addEventListener("dispose", () => disposed++);
	own.dispose();
	expect(disposed).toBe(1);
});

describe("the ground", () => {
	const at = { x: 10, y: 200, z: -30 };
	test("shows only the shadows on it, or a color the lights light, with an edge that fades", () => {
		const shadow = spaceGround(sceneGround({ groundShadowColor: "#102030" }, at, 0.5), 0.01);
		expect(shadow.solid).toBeUndefined();
		expect(shadow.soft!.position.toArray()).toEqual([0.1, -2, -0.3]);
		expect((shadow.soft!.material as MeshStandardMaterial).color.getHexString()).toBe("102030");
		expect((shadow.soft!.material as MeshStandardMaterial).opacity).toBe(0.5);
		const color = spaceGround(sceneGround({ groundShow: "color", groundColor: "#ffffff", groundSize: 500 }, at, 1), 0.01);
		expect(color.solid!.scale.x).toBe(5);
		for (const mesh of [color.solid!, color.soft!]) {
			const shader = { ...ShaderLib.standard };
			(mesh.material as MeshStandardMaterial).onBeforeCompile(shader as never, undefined as never);
			expect(shader.fragmentShader).toContain("length( vGround )");
			expect(mesh.receiveShadow).toBe(true);
		}
		releaseSpaceLights();
	});
});
