// The MCP tool make_character: a blocky character as a 3D model, from a skin picture or from a few words about how
// they look; or a character somebody made, with a face of stickers. Saved as AGENT_FILES_ROOT/models/<name>.glb, like the models other tools make.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { buildBlockyCharacter, pngSize } from "@/model3d/blocky-character";
import { glbJsonRange, gltfNames } from "@/model3d/bones";
import { type CharacterLook, drawSkin, lookProblems } from "@/model3d/draw-skin";
import { hasSlimArms, readSkin } from "@/model3d/skin-face";
import { maskFace } from "@/model3d/face-mask";
import { isGlb, readOwnCharacter } from "@/model3d/own-character";
import { renameWithRetry } from "@/services/storage/server/files";
import { readFacePack } from "./face-pack";
import { MAX_MODEL_BYTES, modelName, modelTarget } from "./model-tool";
import { type ToolSource, toolSourceFile } from "./tool-source";

/** A skin is a few KB; a picture far larger is something else. */
const MAX_SKIN_BYTES = 4 * 1024 * 1024;
export type CharacterInput = ToolSource & { name: string; look?: unknown; slim?: boolean; replace: boolean; /** A pack of stickers (face-pack.ts) for a GLB. */ face?: string; hide?: readonly string[]; parts?: Readonly<Record<string, string>> };

/** The skin's PNG of a file, or why it is none. */
export async function skinBytes(source: ToolSource, filesRoot: string): Promise<{ png: Uint8Array; label: string }> {
	const { file, label } = await toolSourceFile(source, filesRoot);
	if ((await fs.stat(file)).size > MAX_SKIN_BYTES) throw new Error(`${label} is too large for a skin: a skin is a PNG of 64 × 64 pixels.`);
	const png = new Uint8Array(await fs.readFile(file)), size = pngSize(png);
	if (!size || size.width !== 64 || (size.height !== 64 && size.height !== 32)) {
		throw new Error(`${label} is not a skin: a skin is a PNG of 64 × 64 (or 64 × 32) pixels${size ? `, and this is ${size.width} × ${size.height}` : ""}. Without one, pass look to have it drawn.`);
	}
	return { png, label };
}

const targetOf = (name: string, replace: boolean, filesRoot: string) => modelTarget({ name, replace, filesRoot }).catch((error: Error) => { throw new Error(error.message.replace("Pass --replace", "Pass replace: true").replace("another --name", "another name")); });
async function save(file: string, glb: Uint8Array): Promise<void> {
	const staged = `${file}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(staged, glb);
		await renameWithRetry(staged, file);
	} finally {
		await fs.rm(staged, { force: true });
	}
}
/** A GLB's bytes; null for any other file. */
async function modelBytes(file: string): Promise<Uint8Array | null> {
	const handle = await fs.open(file), start = new Uint8Array(24);
	try { await handle.read(start, 0, 24, 0); } finally { await handle.close(); }
	if (!isGlb(start)) return null;
	if ((await fs.stat(file)).size > MAX_MODEL_BYTES) throw new Error("The model is too large.");
	return new Uint8Array(await fs.readFile(file));
}

/** A character's GLB with the face of a pack in place of its own. */
async function withFace({ name, replace, face, hide, parts, ...source }: ToolSource & { name: string; replace: boolean; face: string; hide?: readonly string[]; parts?: Readonly<Record<string, string>> }, filesRoot: string) {
	if (source.file === undefined && source.media === undefined) throw new Error("face: pass the character's GLB as path, or as projectId and media. A character drawn from look has a face already.");
	const { file, label } = await toolSourceFile(source, filesRoot), model = await modelBytes(file);
	if (!model) throw new Error(`face: ${label} is no GLB. Stickers go on a character's GLB; one made from a skin has a face already.`);
	const { pack, style } = await readFacePack(face, filesRoot), target = await targetOf(name, replace, filesRoot);
	const { glb, looks, hid } = maskFace(readOwnCharacter(model, parts).build(), pack, { style, hide }), { from, to } = glbJsonRange(glb), { eye, brow, mouth, extra } = looks;
	await save(target.file, glb);
	return {
		model: target.relative, source: label, bytes: glb.length,
		// What can be moved: not the hundred stickers, which `face` lists by look, nor the shapes under the joints.
		parts: gltfNames(glb.subarray(from, to)).filter((part) => !/_of_file|^(Eye|Pupil)[RL]_|^(Mouth|Extra)_/.test(part)),
		face: { eyes: eye, mouths: mouth, ...(extra.length && { extras: extra }), ...(!brow.length && { brows: "none" }), ...(hid.length && { replaced: hid }) },
		asset: { path: target.relative, type: "model" as const, name },
	};
}

export async function makeCharacter(input: CharacterInput, filesRoot: string) {
	const { name, look, slim, replace, face, hide, parts, ...source } = input;
	if (!modelName.test(name)) throw new Error("Pass a name of 1 to 64 letters, digits, - or _.");
	const given = source.file !== undefined || source.media !== undefined;
	if (given && look !== undefined) throw new Error("Pass a skin (path, or projectId and media) or look, not both.");
	if (face !== undefined) return withFace({ ...source, name, replace, face, hide, parts }, filesRoot);
	const problems = given ? [] : lookProblems(look ?? {});
	if (problems.length) throw new Error(problems.join("; "));
	if (given && await toolSourceFile(source, filesRoot).then(({ file }) => modelBytes(file), () => null)) throw new Error("That is a 3D model, not a skin. Pass face too, such as basic, to give it a face of stickers; without one, use it as it is.");
	const { png, label } = given ? await skinBytes(source, filesRoot) : { png: drawSkin((look ?? {}) as CharacterLook), label: "look" };
	const target = await targetOf(name, replace, filesRoot);
	const picture = readSkin(png), thin = slim ?? (picture !== null && hasSlimArms(picture));
	const glb = buildBlockyCharacter(png, { slim: thin });
	await save(target.file, glb);
	const { from, to } = glbJsonRange(glb);
	return {
		model: target.relative, source: label, slim: thin, bytes: glb.length, parts: gltfNames(glb.subarray(from, to)),
		asset: { path: target.relative, type: "model" as const, name },
	};
}
