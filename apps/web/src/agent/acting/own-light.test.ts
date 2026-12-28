import { afterAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentElement } from "../elements";
import { LIGHTS, lightClips, moodOf, readLights } from "./lights";
import { keptLights, lightsFor } from "./lights-server";
import { buildAnimation, readAnimation } from "./script";

const canvas = { width: 1920, height: 1080 };
const skies: string[] = [];
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => { skies.push(name); return { mediaId: name }; } };
const lines = [{ who: "Ann", says: "here we are", from: 0.6, to: 1.6 }];
const ALLEY = { name: "alley", like: "night", key: "#FFB066", edge: "#2fc9ff", around: "#6a74b8" };
const read = (light: unknown, lights?: Record<string, never> | ReturnType<typeof readLights>["lights"]) => readAnimation({ lines, scenes: [{ place: "yard", light, cast: [{ who: "Ann", at: "middle" }] }] } as never, ["Ann"], { heard: null, length: 3, ...(lights && { lights }) });
const lamps = (light: unknown, lights?: ReturnType<typeof readLights>["lights"]) => {
	const { animation, problems } = read(light, lights);
	expect(problems).toEqual([]);
	return buildAnimation(animation, { canvas, assets, id: "a" }).scenes[0].compound!.elements!.filter((clip: AgentElement) => clip.graphic?.definitionId === "light3d");
};
const colors = (clips: AgentElement[]) => clips.map((clip) => `${clip.name} ${clip.graphic!.params!.lightColor} ${clip.graphic!.params!.lightIntensity}`);

const folder = await fs.mkdtemp(path.join(os.tmpdir(), "lights-"));
afterAll(() => fs.rm(folder, { recursive: true, force: true }));

test("a light of one's own has the lamps of the light it is like, in its colors", () => {
	const { lights, problems } = readLights([ALLEY]);
	expect(problems).toEqual([]);
	const made = lamps("alley", lights), night = lamps("night");
	// The moon in the key's color, a lamp from the other side that night does not have, and the even light: three, where night has two.
	expect(colors(night)).toEqual(["Moon #9db3ff 1.7", "Around #97a6e6 0.85"]);
	expect(colors(made)).toEqual(["Moon #ffb066 1.7", "Edge #2fc9ff 1.4", "Around #6a74b8 0.85"]);
	// The key stands where the moon stands and casts the shadow; the edge is across from it, lower and behind.
	expect(made[0].params).toEqual(night[0].params);
	expect(made[0].graphic!.params!.lightShadow).toBe(true);
	expect(Math.sign(Number(made[1].params!["transform.positionX"]))).toBe(-Math.sign(Number(night[0].params!["transform.positionX"])));
	expect(Number(made[1].params!["transform.positionZ"])).toBeLessThan(0);
	expect(made[1].graphic!.params!.lightShadow).toBeUndefined();
	expect(made[2].graphic!.params!.lightKind).toBe("ambient");
});

test("a light that has lamps from the other side gets the edge's color on them, and strength is on all of it", () => {
	const mood = moodOf({ like: "studio", edge: "#00ff88", strength: 0.5 });
	expect(mood.lamps.map(({ name, color, strength }) => `${name} ${color} ${strength}`)).toEqual(["Key #fff1e0 1.15", "Edge #00ff88 0.8", "Edge 2 #00ff88 0.8", "Around #d9d6f0 0.5"]);
	expect(mood.sky).toBe(LIGHTS.studio.sky);
	expect(moodOf({ like: "night", sky: "sunset" }).sky).toBe("sunset");
});

test("the sky of the scene is that of the light of one's own", () => {
	skies.length = 0;
	lamps({ like: "day", around: "#ffd0d0", sky: "sunset" });
	expect(skies).toContain("sunset");
	expect(skies).not.toContain("day");
});

test("a light written out in the scene is the same as one by its name, and a built-in light is as it was", () => {
	const { name: _, ...written } = ALLEY;
	expect(lamps(written)).toEqual(lamps("alley", readLights([ALLEY]).lights));
	expect(lamps("night").map((clip) => clip.graphic)).toEqual(lightClips("night", { id: "a", length: 1, pixels: 1 }).map((clip) => clip.graphic));
});

test("what is wrong with a light says where it is and what to send", () => {
	expect(readLights({}).problems).toEqual(['lights: a list of lights of your own, each with a name: [{"name": "alley", "like": "night", "key": "#ffb066", "edge": "#2fc9ff", "around": "#6a74b8"}]']);
	expect(readLights([{ name: "Alley 1", like: "night", key: "#ffffff" }]).problems).toEqual(["lights[0].name: small letters, digits and -, such as alley"]);
	expect(readLights([{ name: "night", key: "#ffffff" }]).problems).toEqual(["lights[0].name: night is there already as a light. Take another name"]);
	expect(readLights([ALLEY, ALLEY]).problems).toEqual(["lights[1].name: alley is in lights twice"]);
	expect(readLights([{ name: "alley", like: "dusk", key: "orange", glow: 2, strength: 9 }]).problems).toEqual([
		"lights[0] has no glow: it takes like, key, edge, around, sky, strength",
		"lights[0].like: the light whose lamps it has, one of day, sunset, night, room, tense, dark, studio, neon",
		'lights[0].key: the color of the lamp that casts the shadow as #rrggbb, such as "#ffb066"',
		"lights[0].strength: how bright all of it is, 0.2 to 3 (1: as dusk is)",
	]);
	expect(readLights([{ name: "alley", like: "night" }]).problems).toEqual(["lights[0]: at least one of key, edge, around, sky, strength; for night as it is, give its name"]);
	// In a scene: a name nobody gave is told with the names there are, and a light written out wrong with the scene it is in.
	expect(read("alley").problems).toEqual(['scenes[0].light: no "alley". Pick one of day, sunset, night, room, tense, dark, studio, neon']);
	expect(read("ally", readLights([ALLEY]).lights).problems).toEqual(['scenes[0].light: no "ally" (did you mean alley?). Pick one of day, sunset, night, room, tense, dark, studio, neon, alley']);
	expect(read({ like: "night", key: "red" }).problems).toEqual(['scenes[0].light.key: the color of the lamp that casts the shadow as #rrggbb, such as "#ffb066"']);
});

test("a light written out in a scene with a name is kept under it, as one in lights is", async () => {
	const inScene = { name: "stairs", like: "room", key: "#88aaff" }, kept = path.join(folder, "scene");
	await fs.mkdir(kept);
	const first = await lightsFor(undefined, kept, [{ light: inScene }, { light: "stairs" }, { light: { ...inScene } }, { light: { like: "day", key: "#ffffff" } }]);
	expect([first.problems, first.lights]).toEqual([[], { stairs: { like: "room", key: "#88aaff" } }]);
	// A later scene of the same animation asks for it by its name.
	expect(read("stairs", first.lights).problems).toEqual([]);
	expect(await first.keep()).toEqual(["stairs is kept: from now on a scene asks for it by name with light, in any project, without lights."]);
	expect(await keptLights(kept)).toEqual({ stairs: { like: "room", key: "#88aaff" } });
	// A name that cannot be one, one a light has already, and one name for two lights say so; what else is wrong, the scene says once.
	expect(readLights([ALLEY], [{ light: { ...inScene, name: "Stairs" } }, { light: { ...inScene, name: "night" } }, { light: { ...inScene, name: "alley" } }, { light: inScene }, { light: { ...inScene, key: "#000000" } }, { light: { name: "cellar", like: "night", key: "blue" } }, "no scene"]).problems).toEqual([
		"scenes[0].light.name: small letters, digits and -, such as alley",
		"scenes[1].light.name: night is there already as a light. Take another name",
		'scenes[2].light.name: alley is another light in this animation already. Give this one another name, or ask for that one with "light": "alley"',
		'scenes[4].light.name: stairs is another light in this animation already. Give this one another name, or ask for that one with "light": "stairs"',
	]);
	expect(read({ name: "cellar", like: "night", key: "blue" }).problems).toEqual(['scenes[0].light.key: the color of the lamp that casts the shadow as #rrggbb, such as "#ffb066"']);
});

test("a light given once is kept under its name, and is there the next time without being given", async () => {
	const first = await lightsFor([ALLEY], folder);
	expect(first.problems).toEqual([]);
	expect(await keptLights(folder)).toEqual({});
	expect(await first.keep()).toEqual(["alley is kept: from now on a scene asks for it by name with light, in any project, without lights."]);
	// The next animation gives no lights and asks for it by name.
	const next = await lightsFor(undefined, folder);
	expect(next.lights).toEqual({ alley: { like: "night", key: "#ffb066", edge: "#2fc9ff", around: "#6a74b8" } });
	expect(await next.keep()).toEqual([]);
	expect(colors(lamps("alley", next.lights))).toEqual(["Moon #ffb066 1.7", "Edge #2fc9ff 1.4", "Around #6a74b8 0.85"]);
	// Given again as it is, nothing is written; given with another color, the name has the new one, and the other lights stay.
	expect(await (await lightsFor([ALLEY], folder)).keep()).toEqual([]);
	const changed = await lightsFor([{ ...ALLEY, key: "#ff0000" }, { name: "office", like: "room", strength: 0.6 }], folder);
	expect(await changed.keep()).toEqual(["alley, office are kept: from now on a scene asks for them by name with light, in any project, without lights."]);
	expect(await keptLights(folder)).toEqual({ alley: { like: "night", key: "#ff0000", edge: "#2fc9ff", around: "#6a74b8" }, office: { like: "room", strength: 0.6 } });
});

test("a kept file that is broken, or a light in it that is, is left out instead of stopping the animation", async () => {
	const broken = await fs.mkdtemp(path.join(os.tmpdir(), "lights-"));
	await fs.writeFile(path.join(broken, "lights.json"), "{ not json");
	expect(await keptLights(broken)).toEqual({});
	await fs.writeFile(path.join(broken, "lights.json"), JSON.stringify({ good: { like: "day", key: "#112233" }, bad: { like: "nowhere", key: "#112233" } }));
	expect(await keptLights(broken)).toEqual({ good: { like: "day", key: "#112233" } });
	await fs.rm(broken, { recursive: true, force: true });
});
