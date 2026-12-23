// Starting points for the light of a 3D scene. Each only sets normal light clips, which can then be changed.
import type { StaticMessageKey } from "@/i18n/translate";
import type { ParamValues } from "@/params";
import { isEverywhere, LIGHT_3D_ID } from "./lights";
import type { SceneClip } from "./scene-clips";

/** `from` is in canvas heights from the middle of the scene (y down, z toward the viewer). */
type PresetLight = { nameKey: StaticMessageKey; from?: [number, number, number]; params: ParamValues };
export type LightPreset = { id: "three-point" | "day" | "sunset" | "neon" | "night"; labelKey: StaticMessageKey; lights: PresetLight[] };

/** Light from around, which metal and gloss mirror too. */
const around = (lightColor: string, lightGround: string, lightIntensity: number, more: ParamValues = {}): PresetLight => ({ nameKey: "params.lightSurroundings", params: { lightKind: "surroundings", lightColor, lightGround, lightIntensity, ...more } });

/** The first light of each casts the shadow, and is the one flat and toon models are shaded by. */
export const LIGHT_PRESETS: LightPreset[] = [
	{
		id: "three-point",
		labelKey: "lightPresets.threePoint",
		lights: [
			{ nameKey: "lightPresets.key", from: [-0.8, -0.8, 1.1], params: { lightColor: "#fff3e4", lightIntensity: 2.4, lightShadow: true, shadowOpacity: 0.5, shadowSoftness: 20 } },
			{ nameKey: "lightPresets.fill", from: [1.2, -0.2, 0.9], params: { lightColor: "#dbe7ff", lightIntensity: 0.7 } },
			{ nameKey: "lightPresets.rim", from: [0.7, -0.8, -1.2], params: { lightColor: "#ffffff", lightIntensity: 3 } },
			around("#ffffff", "#8c8c8c", 0.5, { lightRoom: "studio" }),
		],
	},
	{
		id: "day",
		labelKey: "lightPresets.day",
		lights: [
			{ nameKey: "lightPresets.sun", from: [0.9, -1.6, 1.4], params: { lightColor: "#ffdca8", lightIntensity: 4, lightShadow: true, shadowOpacity: 0.65, shadowSoftness: 10 } },
			around("#bcd2ff", "#94907c", 1.3),
		],
	},
	{
		id: "sunset",
		labelKey: "lightPresets.sunset",
		lights: [
			{ nameKey: "lightPresets.sun", from: [1.4, -0.5, 0.6], params: { lightColor: "#ff8a3c", lightIntensity: 3, lightShadow: true, shadowOpacity: 0.55, shadowSoftness: 14 } },
			{ nameKey: "lightPresets.sky", from: [-1, -0.9, 0.5], params: { lightColor: "#7a6cff", lightIntensity: 0.7 } },
			around("#c78bb0", "#7a5a5a", 0.5),
		],
	},
	{
		id: "neon",
		labelKey: "lightPresets.neon",
		lights: [
			{ nameKey: "lightPresets.neonLeft", from: [-1.3, -0.3, 0.5], params: { lightColor: "#ff2d95", lightIntensity: 3, lightShadow: true, shadowOpacity: 0.5, shadowSoftness: 24 } },
			{ nameKey: "lightPresets.neonRight", from: [1.3, -0.3, 0.5], params: { lightColor: "#19d3ff", lightIntensity: 3 } },
			around("#5a3fa0", "#3a2468", 0.45),
		],
	},
	{
		id: "night",
		labelKey: "lightPresets.night",
		lights: [
			{ nameKey: "lightPresets.moon", from: [-0.7, -1.2, 0.5], params: { lightColor: "#9dbbff", lightIntensity: 1.3, lightShadow: true, shadowOpacity: 0.6, shadowSoftness: 30 } },
			around("#34508c", "#1c2844", 0.5),
		],
	},
];

/** A preset's lights as clips of a scene on this canvas. */
export function presetLights(preset: LightPreset, canvas: { height: number }, t: (key: StaticMessageKey) => string): SceneClip[] {
	return preset.lights.map(({ nameKey, from = [0, 0, 0], params }) => ({
		definitionId: LIGHT_3D_ID, name: t(nameKey),
		params: {
			...(isEverywhere(params.lightKind) ? {} : Object.fromEntries((["X", "Y", "Z"] as const).map((axis, i) => [`transform.position${axis}`, Math.round(from[i] * canvas.height)]))),
			...params,
		},
	}));
}
