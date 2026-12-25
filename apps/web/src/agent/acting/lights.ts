// The light of an animated scene by name: a key light with a shadow, a colored one from the other side, and even light
// around, with the sky that goes with it. Places are in units from the middle of the floor.
import type { SkyName } from "@/model3d/blocky-place";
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

export function lightClips(name: LightName, { id, length, pixels, full }: { id: string; length: number; pixels: number; /** The place brings what comes back into its shadows (minecraft/bake.ts). */ full?: boolean }): AgentElement[] {
	return (LIGHTS[name] as Mood).lamps.map(({ name: lamp, at, color, strength, shadow }, i) => ({
		agent_id: `${id}-light-${i + 1}`, name: lamp, start: 0, duration: length,
		graphic: { definitionId: "light3d", params: { lightKind: at ? "directional" : "ambient", lightColor: color, lightIntensity: strength, ...(shadow && { lightShadow: true, shadowSoftness: 6, shadowOpacity: full ? 1 : 0.55 }) } },
		...(at && { params: { "transform.positionX": Math.round(at[0] * pixels), "transform.positionY": Math.round(-at[1] * pixels), "transform.positionZ": Math.round(at[2] * pixels) } }),
	}));
}
