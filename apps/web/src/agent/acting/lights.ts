// The light of an animated scene by name: a key light with a shadow, a colored one from the other side, and even light
// around, with the sky that goes with it. Places are in units from the middle of the floor. And a light of one's own:
// one of these with other colors, under a name.
import { SKY_NAMES, type SkyName } from "@/model3d/blocky-place";
import type { AgentElement } from "../elements";

type Lamp = { name: string; at?: [number, number, number]; color: string; strength: number; shadow?: true };
type Mood = { what: string; sky: SkyName; lamps: Lamp[] };
const around = (color: string, strength: number): Lamp => ({ name: "Around", color, strength });

export const LIGHTS = {
	day: { what: "sunny", sky: "day", lamps: [{ name: "Sun", at: [5, 9, 12], color: "#fff0d2", strength: 2.9, shadow: true }, around("#dbe6ff", 1.4)] },
	sunset: { what: "warm and low", sky: "sunset", lamps: [{ name: "Sun", at: [-4, 4.5, 9], color: "#ffb066", strength: 3, shadow: true }, { name: "Sky", at: [7, 6, 6], color: "#8f86ff", strength: 1.1 }, around("#e8c2d4", 1.15)] },
	night: { what: "blue moonlight", sky: "night", lamps: [{ name: "Moon", at: [-4, 9, 6], color: "#9db3ff", strength: 1.7, shadow: true }, around("#97a6e6", 0.85)] },
	room: { what: "a warm lamp indoors", sky: "day", lamps: [{ name: "Lamp", at: [2, 8, 7], color: "#ffe6bd", strength: 2.4, shadow: true }, around("#e6e4ff", 1.25)] },
	tense: { what: "red, for a fight or a scolding", sky: "night", lamps: [{ name: "Red", at: [3, 5, 7], color: "#ff6a52", strength: 3, shadow: true }, { name: "Blue", at: [-6, 2, 3], color: "#7f8dff", strength: 1 }, around("#d98a98", 0.95)] },
	dark: { what: "only a screen shines", sky: "night", lamps: [{ name: "Screen", at: [-4, 3, 6], color: "#8ab6ff", strength: 2.4, shadow: true }, around("#7d86d0", 0.6)] },
	studio: { what: "soft, with colored edges", sky: "night", lamps: [{ name: "Key", at: [-3, 5, 8], color: "#fff1e0", strength: 2.3, shadow: true }, { name: "Edge", at: [5, 4, -4], color: "#ff9ad0", strength: 1.6 }, { name: "Edge 2", at: [-5, 4, -4], color: "#7fc4ff", strength: 1.6 }, around("#d9d6f0", 1)] },
	neon: { what: "pink and blue", sky: "night", lamps: [{ name: "Pink", at: [-6, 3, 5], color: "#ff4fa3", strength: 3, shadow: true }, { name: "Blue", at: [6, 3, 5], color: "#2fc9ff", strength: 2.6 }, around("#8a6fd0", 0.7)] },
} satisfies Record<string, Mood>;
export type LightName = keyof typeof LIGHTS;
export const LIGHT_NAMES = Object.keys(LIGHTS) as LightName[];

/** A light with colors of one's own: the lamps of `like` stand where they stand, in these colors. */
export type OwnLight = { like: LightName; key?: string; edge?: string; around?: string; sky?: SkyName; strength?: number };
const OWN = ["like", "key", "edge", "around", "sky", "strength"] as const, COLOR = /^#[0-9a-f]{6}$/i, LIGHT_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const EXAMPLE = '{"like": "night", "key": "#ffb066", "edge": "#2fc9ff", "around": "#6a74b8"}';
const isRaw = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** A light of one's own as it was written, or what is wrong with it. `label`: where it is in what was sent. */
export function readLight(raw: unknown, label: string): { light?: OwnLight; problems: string[] } {
	if (!isRaw(raw)) return { problems: [`${label}: one of ${LIGHT_NAMES.join(", ")}, or colors of your own: ${EXAMPLE}`] };
	const problems: string[] = [], { like = "day", key, edge, around, sky, strength } = raw;
	for (const field of Object.keys(raw)) if (field !== "name" && !(OWN as readonly string[]).includes(field)) problems.push(`${label} has no ${field}: it takes ${OWN.join(", ")}`);
	if (!LIGHT_NAMES.includes(like as LightName)) problems.push(`${label}.like: the light whose lamps it has, one of ${LIGHT_NAMES.join(", ")}`);
	for (const [field, color, what] of [["key", key, "the lamp that casts the shadow"], ["edge", edge, "the lamp from the other side"], ["around", around, "the even light around"]] as const) {
		if (color !== undefined && !(typeof color === "string" && COLOR.test(color))) problems.push(`${label}.${field}: the color of ${what} as #rrggbb, such as "#ffb066"`);
	}
	if (sky !== undefined && !SKY_NAMES.includes(sky as SkyName)) problems.push(`${label}.sky: one of ${SKY_NAMES.join(", ")}`);
	if (strength !== undefined && !(typeof strength === "number" && strength >= 0.2 && strength <= 3)) problems.push(`${label}.strength: how bright all of it is, 0.2 to 3 (1: as ${typeof like === "string" ? like : "day"} is)`);
	if (key === undefined && edge === undefined && around === undefined && sky === undefined && strength === undefined) problems.push(`${label}: at least one of key, edge, around, sky, strength; for ${typeof like === "string" ? like : "a light"} as it is, give its name`);
	if (problems.length) return { problems };
	const color = (value: unknown) => (value as string).toLowerCase();
	return { problems, light: { like: like as LightName, ...(key !== undefined && { key: color(key) }), ...(edge !== undefined && { edge: color(edge) }), ...(around !== undefined && { around: color(around) }), ...(sky !== undefined && { sky: sky as SkyName }), ...(strength !== undefined && { strength: strength as number }) } };
}

/**
 * What `lights` of make_animation says: lights of one's own by their names. And those written out in a scene
 * (`scenes`) with a name, which are lights by that name as well; what else is wrong with such a one, its scene says.
 */
export function readLights(input: unknown, scenes?: unknown): { lights: Record<string, OwnLight>; problems: string[] } {
	const lights: Record<string, OwnLight> = {}, problems: string[] = [];
	const named = (raw: unknown, label: string): string | undefined => {
		const name = isRaw(raw) ? raw.name : undefined;
		if (typeof name !== "string" || !LIGHT_NAME.test(name)) { problems.push(`${label}.name: small letters, digits and -, such as alley`); return; }
		if (LIGHT_NAMES.includes(name as LightName)) { problems.push(`${label}.name: ${name} is there already as a light. Take another name`); return; }
		return name;
	};
	if (input !== undefined && !Array.isArray(input)) problems.push(`lights: a list of lights of your own, each with a name: [{"name": "alley", ${EXAMPLE.slice(1)}]`);
	else input?.forEach((raw: unknown, i: number) => {
		const label = `lights[${i}]`, name = named(raw, label);
		if (name === undefined) return;
		if (name in lights) { problems.push(`${label}.name: ${name} is in lights twice`); return; }
		const read = readLight(raw, label);
		problems.push(...read.problems);
		if (read.light) lights[name] = read.light;
	});
	if (Array.isArray(scenes)) scenes.forEach((scene: unknown, i) => {
		const raw = isRaw(scene) ? scene.light : undefined, label = `scenes[${i}].light`;
		if (!isRaw(raw) || raw.name === undefined) return;
		const name = named(raw, label), { light } = readLight(raw, label);
		if (name === undefined || !light) return;
		if (name in lights && JSON.stringify(lights[name]) !== JSON.stringify(light)) problems.push(`${label}.name: ${name} is another light in this animation already. Give this one another name, or ask for that one with "light": "${name}"`);
		else lights[name] = light;
	});
	return { lights, problems };
}

/** The lamps and the sky of a light of one's own. A light without a lamp from the other side gets one for `edge`: across from the key, lower and behind. */
export function moodOf({ like, key, edge, around, sky, strength = 1 }: OwnLight): { sky: SkyName; lamps: Lamp[] } {
	const base = LIGHTS[like] as Mood, [first] = base.lamps, has = base.lamps.some((lamp, i) => i > 0 && lamp.at);
	const lamps = base.lamps.flatMap((lamp, i): Lamp[] => {
		const color = i === 0 ? key : lamp.at ? edge : around, colored = { ...lamp, color: color ?? lamp.color, strength: Math.round(lamp.strength * strength * 1000) / 1000 };
		// The lamp for the edge comes before the even light, as in the lights that have one.
		return edge && !has && !lamp.at && first.at ? [{ name: "Edge", at: [-first.at[0], Math.round(first.at[1] * 0.6 * 10) / 10, -Math.abs(first.at[2]) * 0.5], color: edge, strength: Math.round(1.4 * strength * 1000) / 1000 }, colored] : [colored];
	});
	return { sky: sky ?? base.sky, lamps };
}

export function lightClips(name: LightName, { id, length, pixels, full, own }: { id: string; length: number; pixels: number; /** The place brings what comes back into its shadows (minecraft/bake.ts). */ full?: boolean; /** Colors of one's own on the lamps of `name`. */ own?: OwnLight }): AgentElement[] {
	return (own ? moodOf(own) : LIGHTS[name] as Mood).lamps.map(({ name: lamp, at, color, strength, shadow }, i) => ({
		agent_id: `${id}-light-${i + 1}`, name: lamp, start: 0, duration: length,
		graphic: { definitionId: "light3d", params: { lightKind: at ? "directional" : "ambient", lightColor: color, lightIntensity: strength, ...(shadow && { lightShadow: true, shadowSoftness: 6, shadowOpacity: full ? 1 : 0.55 }) } },
		...(at && { params: { "transform.positionX": Math.round(at[0] * pixels), "transform.positionY": Math.round(-at[1] * pixels), "transform.positionZ": Math.round(at[2] * pixels) } }),
	}));
}
