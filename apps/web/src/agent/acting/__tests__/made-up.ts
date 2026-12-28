// Made-up models and what a camera clip shows, for the tests of shots, cameras, places and looks.
import { getBezierPoint } from "@/animation/bezier";
import { emptyGeometry, GlbWriter } from "@/model3d/glb-writer";
import { CANVAS_UNITS } from "@/space3d/units";
import { type AgentElement, agentEasingCurve } from "../../elements";
import type { Vec3 } from "../rig";

/** A file of boxes, each a named part: its size and where its middle is, in the file's units. */
export function boxesFile(parts: readonly { name: string; size: Vec3; middle: Vec3 }[]): Uint8Array {
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7, 0, 4, 1, 1, 4, 5, 2, 3, 6, 3, 7, 6, 0, 2, 4, 2, 6, 4, 1, 5, 3, 3, 5, 7);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Root", children: parts.map((_, i) => i + 1) }, ...parts.map(({ name, size, middle }) => ({ name, mesh: 0, translation: middle, scale: size }))], meshes: [{ primitives: [file.primitive(geometry, 0)] }], materials: [{}] });
}
/** A tower with a door in its front and a flag on top, and a car with a window in its front. */
export const FILES = {
	Tower: boxesFile([{ name: "Wall", size: [2, 6, 2], middle: [0, 3, 0] }, { name: "Door", size: [0.8, 1.6, 0.1], middle: [0, 0.8, 1.03] }, { name: "Flag", size: [0.6, 0.4, 0.05], middle: [0.3, 6.4, 0] }]),
	Car: boxesFile([{ name: "Floor", size: [1.6, 0.3, 3], middle: [0, 0.35, 0] }, { name: "Roof", size: [1.6, 0.1, 2], middle: [0, 1.45, 0] }, { name: "Back", size: [1.6, 0.9, 0.1], middle: [0, 0.95, -1] }, { name: "Window", size: [1.2, 0.5, 0.02], middle: [0, 1.1, 1] }]),
};

/** A number of a camera clip at a time: its keyframes with their easing, as the editor plays them, or its setting. */
export function valueOf(camera: AgentElement, path: string, at: number): number {
	const keys = (camera.keyframes ?? []).filter((key) => key.path === path), next = keys.findIndex((key) => key.time > at);
	if (!keys.length) return Number(camera.params?.[path] ?? camera.graphic!.params![path]);
	if (next <= 0) return Number(keys.at(next < 0 ? -1 : 0)!.value);
	const [a, b] = [keys[next - 1], keys[next]], curve = agentEasingCurve(a.easing), share = (at - a.time) / (b.time - a.time);
	if (!curve) return Number(a.value) + (Number(b.value) - Number(a.value)) * share;
	// The moment on the curve whose time is this one, then its height.
	let [low, high] = [0, 1];
	for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (getBezierPoint({ progress: mid, p0: 0, p1: curve[0], p2: curve[2], p3: 1 }) < share) low = mid; else high = mid; }
	return Number(a.value) + (Number(b.value) - Number(a.value)) * getBezierPoint({ progress: (low + high) / 2, p0: 0, p1: curve[1], p2: curve[3], p3: 1 });
}
/** Where a camera clip stands at a time, and where a place of the scene is in its picture (1: an edge). */
export function pictureOf(camera: AgentElement, canvas: { width: number; height: number }, at = 0) {
	const pixels = canvas.height / CANVAS_UNITS, value = (path: string) => valueOf(camera, path, at);
	const [orbit, elevation] = [value("cameraOrbit"), value("cameraElevation")].map((degrees) => (degrees * Math.PI) / 180), distance = value("cameraDistance"), high = Math.tan((value("cameraFov") * Math.PI) / 360);
	const looks: Vec3 = [value("transform.positionX") / pixels, -value("transform.positionY") / pixels, value("transform.positionZ") / pixels];
	const to: Vec3 = [Math.sin(orbit) * Math.cos(elevation), Math.sin(elevation), Math.cos(orbit) * Math.cos(elevation)], right: Vec3 = [Math.cos(orbit), 0, -Math.sin(orbit)], up: Vec3 = [-Math.sin(orbit) * Math.sin(elevation), Math.cos(elevation), -Math.cos(orbit) * Math.sin(elevation)];
	const eye = looks.map((value, i) => value + to[i] * distance) as Vec3, dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const seen = (place: Vec3) => { const off = place.map((value, i) => value - looks[i]) as Vec3, away = distance - dot(off, to); return { x: dot(off, right) / (away * high * (canvas.width / canvas.height)), y: dot(off, up) / (away * high), away }; };
	return { eye, looks, seen, inside: (place: Vec3, most = 1) => { const { x, y, away } = seen(place); return away > 0 && Math.abs(x) <= most && Math.abs(y) <= most; } };
}
