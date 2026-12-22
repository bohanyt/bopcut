// Starting points for the light of a 3D scene. Each only sets normal light clips, which can then be changed.
import type { StaticMessageKey } from "@/i18n/translate";
import type { ParamValues } from "@/params";
import { LIGHT_3D_ID } from "./lights";
import type { SceneClip } from "./scene-clips";

/** `from` is in canvas heights from the middle of the scene (y down, z toward the viewer). */
type PresetLight = { nameKey: StaticMessageKey; from?: [number, number, number]; params: ParamValues };
export type LightPreset = { id: "three-point" | "day" | "sunset" | "neon" | "night"; labelKey: StaticMessageKey; lights: PresetLight[] };

const ambient = (lightColor: string, lightIntensity: number): PresetLight => ({ nameKey: "params.ambientIntensity", params: { lightKind: "ambient", lightColor, lightIntensity } });

/** The first light of each casts the shadow, and is the one flat and toon models are shaded by. */
export const LIGHT_PRESETS: LightPreset[] = [
	{
		id: "three-point",
		labelKey: "lightPresets.threePoint",
		lights: [
			{ nameKey: "lightPresets.key", from: [-0.8, -0.8, 1.1], params: { lightColor: "#fff3e4", lightIntensity: 2.4, lightShadow: true, shadowOpacity: 0.5, shadowSoftness: 20 } },
			{ nameKey: "lightPresets.fill", from: [1.2, -0.2, 0.9], params: { lightColor: "#dbe7ff", lightIntensity: 0.7 } },
			{ nameKey: "lightPresets.rim", from: [0.7, -0.8, -1.2], params: { lightColor: "#ffffff", lightIntensity: 3 } },
			ambient("#ffffff", 0.25),
		],
	},
	{
		id: "day",
		labelKey: "lightPresets.day",
		lights: [
			{ nameKey: "lightPresets.sun", from: [0.9, -1.6, 1.4], params: { lightColor: "#ffdca8", lightIntensity: 4, lightShadow: true, shadowOpacity: 0.65, shadowSoftness: 10 } },
			ambient("#bcd2ff", 1.1),
		],
	},
	{
		id: "sunset",
		labelKey: "lightPresets.sunset",
		lights: [
			{ nameKey: "lightPresets.sun", from: [1.4, -0.5, 0.6], params: { lightColor: "#ff8a3c", lightIntensity: 3, lightShadow: true, shadowOpacity: 0.55, shadowSoftness: 14 } },
			{ nameKey: "lightPresets.sky", from: [-1, -0.9, 0.5], params: { lightColor: "#7a6cff", lightIntensity: 0.7 } },
			ambient("#c78bb0", 0.4),
		],
	},
	{
		id: "neon",
		labelKey: "lightPresets.neon",
		lights: [
			{ nameKey: "lightPresets.neonLeft", from: [-1.3, -0.3, 0.5], params: { lightColor: "#ff2d95", lightIntensity: 3, lightShadow: true, shadowOpacity: 0.5, shadowSoftness: 24 } },
			{ nameKey: "lightPresets.neonRight", from: [1.3, -0.3, 0.5], params: { lightColor: "#19d3ff", lightIntensity: 3 } },
			ambient("#5a3fa0", 0.35),
		],
	},
	{
		id: "night",
		labelKey: "lightPresets.night",
		lights: [
			{ nameKey: "lightPresets.moon", from: [-0.7, -1.2, 0.5], params: { lightColor: "#9dbbff", lightIntensity: 1.3, lightShadow: true, shadowOpacity: 0.6, shadowSoftness: 30 } },
			ambient("#34508c", 0.4),
		],
	},
];

/** A preset's lights as clips of a scene on this canvas. */
export function presetLights(preset: LightPreset, canvas: { height: number }, t: (key: StaticMessageKey) => string): SceneClip[] {
	return preset.lights.map(({ nameKey, from = [0, 0, 0], params }) => ({
		definitionId: LIGHT_3D_ID, name: t(nameKey),
		params: {
			...(params.lightKind === "ambient" ? {} : Object.fromEntries((["X", "Y", "Z"] as const).map((axis, i) => [`transform.position${axis}`, Math.round(from[i] * canvas.height)]))),
			...params,
		},
	}));
}
