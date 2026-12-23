import { describe, expect, test } from "bun:test";
import { GROUND_3D_ID, GROUND_3D_PARAMS, isEverywhere, LIGHT_3D_ID, LIGHT_3D_PARAMS, lightsOf, MOST_LIGHTS, MOST_SHADOWS, reaches, type SceneLight, sceneGround, sceneLight, shadingLight, startPlace, towardLight } from "./lights";

const origin = { x: 0, y: 0, z: 0 };
const light = (params: Parameters<typeof sceneLight>[0] = {}, from = origin, opacity = 1) => sceneLight(params, from, opacity);
const ground = sceneGround({}, origin, 1);

describe("a light of a 3D scene", () => {
	test("has the settings of its clip, shines from where the clip is, and fades with it", () => {
		expect(light({ lightKind: "spot", lightColor: "#ff0000", lightIntensity: 4, lightTargetX: 10, lightTargetY: 20, lightTargetZ: -30, lightAngle: 60, lightEdge: 0.5, lightShadow: true, shadowOpacity: 0.7, shadowSoftness: 12 }, { x: 1, y: 2, z: 3 }, 0.5)).toEqual({
			kind: "spot", color: "#ff0000", strength: 2, from: { x: 1, y: 2, z: 3 }, target: { x: 10, y: 20, z: -30 }, angle: 60, edge: 0.5, shadow: { opacity: 0.35, softness: 12 },
		});
	});

	test("that goes out takes its shadows with it, and leaves them to the lights below", () => {
		const shadow = (lightIntensity: number, opacity = 1) => (light({ lightShadow: true, lightIntensity }, origin, opacity) as SceneLight).shadow;
		expect([shadow(8)?.opacity, shadow(1)?.opacity, shadow(0.5)?.opacity, shadow(2, 0.1)?.opacity]).toEqual([0.5, 0.5, 0.25, 0.05]);
		expect([shadow(0), shadow(2, 0)]).toEqual([null, null]);
		const out = Array.from({ length: MOST_SHADOWS }, () => light({ lightShadow: true, lightIntensity: 0 }));
		expect(lightsOf([...out, light({ lightShadow: true })], null).lights.at(-1)?.shadow).not.toBeNull();
	});

	test("with nothing set, or something wrong, is as its settings start", () => {
		const start = Object.fromEntries(LIGHT_3D_PARAMS.map((param) => [param.key, param.default]));
		expect(light()).toEqual(light(start));
		expect(light({ lightKind: "sun", lightColor: "red", lightIntensity: -3, lightAngle: 400, lightEdge: "x" })).toMatchObject({ kind: "directional", color: "#ffffff", strength: 0, angle: 160, edge: 0.3, shadow: null });
		expect(sceneGround(Object.fromEntries(GROUND_3D_PARAMS.map((param) => [param.key, param.default])), origin, 1)).toEqual(ground);
	});

	test("an ambient one has only a color and a strength", () => {
		expect(light({ lightKind: "ambient", lightColor: "#00ff0080", lightShadow: true })).toEqual({ kind: "ambient", color: "#00ff00", strength: 2 });
	});

	test("surroundings have a color from above and one from below, an open sky or a studio, and no place", () => {
		expect(light({ lightKind: "surroundings", lightColor: "#a0c0ff", lightGround: "#604020", lightIntensity: 1.5, lightShadow: true }, { x: 5, y: 5, z: 5 }, 0.5)).toEqual({ kind: "surroundings", color: "#a0c0ff", ground: "#604020", room: "sky", strength: 0.75 });
		expect(light({ lightKind: "surroundings", lightRoom: "studio" })).toMatchObject({ room: "studio" });
		expect(["directional", "point", "spot", "ambient", "surroundings", undefined].filter(isEverywhere)).toEqual(["ambient", "surroundings"]);
	});
});

describe("what lights a 3D scene", () => {
	test("without lights, what a 3D clip starts with, and its shadow once there is a ground", () => {
		const { lights, ambient } = lightsOf([], null);
		expect(lights).toMatchObject([{ kind: "directional", color: "#ffffff", strength: 2, shadow: null }]);
		expect(towardLight(lights[0].from, lights[0].target).map((n) => n * Math.sqrt(50))).toEqual([expect.closeTo(3, 9), expect.closeTo(4, 9), expect.closeTo(5, 9)]);
		expect(ambient).toEqual([{ color: "#ffffff", strength: 0.5 }]);
		expect(lightsOf([], ground).lights[0].shadow).not.toBeNull();
	});

	test("its own lights take the place of the starting light, and its ambient light that of the ambient one", () => {
		const own = lightsOf([light({ lightColor: "#ff0000" })], ground);
		expect(own.lights).toMatchObject([{ color: "#ff0000", shadow: null }]);
		expect(own.ambient[0].strength).toBe(0.5);
		const dim = lightsOf([light({ lightKind: "ambient", lightIntensity: 0.1 })], null);
		expect(dim.lights).toEqual(lightsOf([], null).lights);
		expect(dim.ambient).toEqual([{ color: "#ffffff", strength: 0.1 }]);
	});

	test("surroundings take the place of the starting ambient light, and leave the starting light", () => {
		const { lights, ambient, surroundings } = lightsOf([light({ lightKind: "surroundings", lightIntensity: 1 }), light({ lightKind: "surroundings", lightIntensity: 3 })], null);
		expect(lights).toEqual(lightsOf([], null).lights);
		expect(ambient).toEqual([]);
		expect(surroundings?.strength).toBe(1);
		expect(lightsOf([light({ lightKind: "surroundings" }), light({ lightKind: "ambient", lightIntensity: 0.2 })], null).ambient).toEqual([{ color: "#ffffff", strength: 0.2 }]);
		// Every other scene is drawn as before.
		expect(lightsOf([light()], ground)).not.toHaveProperty("surroundings");
	});

	test("only so many lights count, and only so many of them cast shadows: the ones on top", () => {
		const { lights } = lightsOf(Array.from({ length: MOST_LIGHTS + 4 }, (_, i) => light({ lightIntensity: i, lightShadow: i > 0 })), null);
		expect(lights.map(({ strength }) => strength)).toEqual(Array.from({ length: MOST_LIGHTS }, (_, i) => i));
		expect(lights.flatMap(({ strength, shadow }) => (shadow ? [strength] : []))).toEqual(Array.from({ length: MOST_SHADOWS }, (_, i) => i + 1));
	});
});

describe("how far a light reaches", () => {
	const lamp = (params: object) => light(params as never, { x: 0, y: -1000, z: 0 }) as SceneLight;
	test("a lamp is at its strength one canvas height away, and four times as strong at half of that", () => {
		const point = lamp({ lightKind: "point" });
		expect(reaches(point, origin, 1000)).toBeCloseTo(1, 9);
		expect(reaches(point, { x: 0, y: -500, z: 0 }, 1000)).toBeCloseTo(4, 9);
		expect(reaches(lamp({}), { x: 0, y: -500, z: 0 }, 1000)).toBe(1);
	});

	test("a spot light lights its cone, with a soft edge", () => {
		const spot = lamp({ lightKind: "spot", lightAngle: 90, lightEdge: 0.5 });
		const across = (degrees: number) => reaches(spot, { x: Math.sin((degrees * Math.PI) / 180) * 1000, y: -1000 + Math.cos((degrees * Math.PI) / 180) * 1000, z: 0 }, 1000);
		expect(across(0)).toBeCloseTo(1, 9);
		expect(across(22)).toBeCloseTo(1, 9);
		expect(across(35)).toBeGreaterThan(0.05);
		expect(across(35)).toBeLessThan(0.95);
		expect(across(46)).toBe(0);
	});
});

describe("the one light for flat and toon shading", () => {
	const height = 1000;
	test("is the topmost directional light", () => {
		const scene = lightsOf([light({ lightKind: "point" }), light({ lightColor: "#ff0000", lightIntensity: 1 }, { x: 0, y: -10, z: 0 }), light({ lightColor: "#00ff00" })], null);
		expect(shadingLight(scene, { x: 300, y: 0, z: 0 }, height)).toEqual({ direction: [0, 1, 0], color: "#ff0000", strength: 0.5, ambient: [1, 1, 1] });
	});

	test("else the topmost other one, from the side and as strongly as it reaches the model", () => {
		const scene = lightsOf([light({ lightKind: "point", lightColor: "#0000ff" }, { x: -1000, y: 0, z: 0 }), light({ lightKind: "ambient", lightColor: "#ff0000", lightIntensity: 0.25 }), light({ lightKind: "ambient", lightColor: "#ff00ff", lightIntensity: 0.5 })], null);
		expect(shadingLight(scene, { x: 1000, y: 0, z: 0 }, height)).toEqual({ direction: [-1, 0, 0], color: "#0000ff", strength: 0.25, ambient: [1.5, 0, 1] });
	});

	test("gets as much from surroundings as from an ambient light of their strength, half from above and half from below", () => {
		const { ambient } = shadingLight(lightsOf([light({ lightKind: "surroundings", lightColor: "#ffffff", lightGround: "#000000", lightIntensity: 1 })], null), origin, height);
		expect(ambient).toEqual([1, 1, 1]);
	});

	test("in a scene without lights is the starting one at its strength", () => {
		expect(shadingLight(lightsOf([], null), origin, height).strength).toBe(1);
	});
});

test("a new light shines as the starting one, and a new ground is under a model fitted to the frame", () => {
	const canvas = { width: 1080, height: 1920 };
	const place = startPlace(LIGHT_3D_ID, canvas);
	const from = { x: place["transform.positionX"] as number, y: place["transform.positionY"] as number, z: place["transform.positionZ"] as number };
	const { lights: [start] } = lightsOf([], null);
	for (const [i, n] of towardLight(from, origin).entries()) expect(n).toBeCloseTo(towardLight(start.from, start.target)[i], 3);
	expect(startPlace(GROUND_3D_ID, canvas)).toEqual({ "transform.positionY": 373 });
	expect(startPlace("rectangle", canvas)).toEqual({});
	// A light where it shines at has a direction as well.
	expect(towardLight(from, from)).toEqual(towardLight(start.from, start.target));
});
