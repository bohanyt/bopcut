// The film of the checks `smooth` and `still`: ten quick overlays and two 3D scenes, and its files, written into SCRATCH/media.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { scratch } from "../sources/lib.mjs";
import { crane, dice, png } from "./made-up.mjs";
import { camera, graphic, ground, image, light, mask, model, scene, words } from "./scenes.mjs";

const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
export const write = (name, bytes) => fs.writeFileSync(path.join(media, name), bytes);
write("dice.glb", dice());
write("crane.glb", crane());
const plain = (w, h, color) => png(Array.from({ length: h }, () => Array.from({ length: w }, () => color)));
const COLORS = [[200, 60, 60], [60, 200, 60], [60, 60, 200], [200, 200, 60], [60, 200, 200]];
const SIZES = [[1200, 900], [640, 360], [900, 1200], [320, 320], [2400, 1600]];
for (const [i, [w, h]] of SIZES.entries()) write(`p${i}.png`, plain(w, h, COLORS[i]));
for (const [i, color] of ["orange", "purple", "teal"].entries()) {
	const from = ["-f", "lavfi", "-i", `color=${color}:s=${480 + i * 160}x${270 + i * 90}:r=30:d=3`];
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...from, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "30", path.join(media, `v${i}.mp4`)], { windowsHide: true });
}
export const files = [
	...["dice.glb", "crane.glb"].map((id) => ({ id, model: true, silent: true })),
	...SIZES.map(([width, height], i) => ({ id: `p${i}.png`, width, height, silent: true })),
	...[0, 1, 2].map((i) => ({ id: `v${i}.mp4`, width: 480 + i * 160, height: 270 + i * 90, silent: true })),
];

export const FIRST = 3;
export const STEP = 0.5;
const at = (nth, more = {}) => ({ start: FIRST + nth * STEP, seconds: STEP, ...more });
const small = { scaleX: 0.5, scaleY: 0.5 };
export const kind = (type, params) => [{ id: type, type, enabled: true, params }];
const clip = (id, file, nth, more) => ({ ...image(id, file, small, at(nth, more)), type: "video", sourceDuration: 360000 });
/** Ten of them on one track, one right after the other: each is another kind of thing, and wants something of its own. */
export const overlays = [
	image("o0", "p0.png", small, at(0)),
	clip("o1", "v0.mp4", 1),
	image("o2", "p1.png", small, at(2, { effects: kind("blur", { intensity: 40 }) })),
	clip("o3", "v1.mp4", 3, { effects: kind("black-white", { intensity: 100, contrast: 0 }) }),
	image("o4", "p2.png", small, at(4, { masks: [mask("heart", {})] })),
	image("o5", "p3.png", { ...small, blendMode: "screen" }, at(5)),
	clip("o6", "v2.mp4", 6, { effects: kind("pixelate", { size: 30 }) }),
	image("o7", "p4.png", { scaleX: 0.3, scaleY: 0.3 }, at(7)),
	image("o8", "p0.png", small, at(8, { effects: kind("glow", { intensity: 60, threshold: 20 }) })),
	image("o9", "p1.png", small, at(9, { masks: [mask("freeform", { path: [[-0.3, -0.3], [0.3, -0.3], [0, 0.4]] })] })),
];
export const [ONE, TWO, END] = [FIRST + 10 * STEP + 3, FIRST + 10 * STEP + 7, FIRST + 10 * STEP + 9];
export const compound = (id, sceneId, start) => ({ ...image(id, null, {}, { start, seconds: 2 }), type: "compound", mediaId: undefined, sceneId });
const inside = { seconds: 2 };
export const text = scene(
	[
		overlays,
		[compound("space1", "s2", ONE), compound("space2", "s3", TWO)],
		// Texts above all of them: when something comes below them they are the same in another row.
		words("always", "Always there", { y: 150, fontSize: 6 }, { seconds: END }),
		[1, 4, 8].map((nth) => words(`w${nth}`, `Words ${nth}`, { y: -140, fontSize: 10 }, at(nth))),
		[graphic("star", "star", { y: -60, scaleX: 0.3, scaleY: 0.3, fill: "#ffee00" }, at(5))],
	],
	{
		isFlat: true,
		seconds: END,
		scenes: [
			["s2", [model("dice", "dice.glb", { scaleX: 0.4, scaleY: 0.4 }, inside), light("sun", { x: 200, y: -500, z: 400, lightShadow: true }, inside), ground({ y: 110, groundShow: "color", groundColor: "#777777" }, inside), camera({}, inside)], false],
			["s3", [image("card", "p3.png", { x: -150, z: -80, scaleX: 0.3, scaleY: 0.3 }, inside), model("crane", "crane.glb", { modelAnimationName: "swing", modelAnimationLoop: "loop", scaleX: 0.7, scaleY: 0.7 }, inside), words("inner", "In the space", { y: 120, z: 40, fontSize: 6 }, inside), light("around", { lightKind: "surroundings", lightRoom: "studio", lightIntensity: 1 }, inside), camera({ cameraGlow: 20 }, inside)], false],
		],
	},
);
