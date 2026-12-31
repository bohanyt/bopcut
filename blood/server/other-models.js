// A 3D model of another program as a .glb, for a file an agent brings in: the same readers as in the page
// (web/space/other.js), in a thread. A page takes in the pictures that are inside of a file too. Here nothing can open
// them, so what has some comes in without, and `pictures` says so.
//
//   const { glb, pictures } = await otherModel("robot.fbx");

import { inThread } from "./thread.js";

/** Whether a file is a model that has to become a .glb first, by its name. */
export const isOtherModel = (name) => /\.(gltf|vrm|fbx|obj|dae|stl|ply)$/i.test(name);
/** Larger files are not read, in bytes. */
export const LARGEST_MODEL = 256 * 1024 * 1024;

/** `{ glb, pictures }`: the bytes of the model, and how many pictures inside of the file were left out. */
export function otherModel(path, { signal, longest = 180000 } = {}) {
	return inThread(new URL("./other-models-worker.js", import.meta.url), { path }, { signal, longest, tooLong: "This model takes too long to read.", fell: "This model can't be read" });
}
