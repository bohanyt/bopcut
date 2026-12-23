// The MCP tool make_character: a blocky character as a 3D model, from a skin picture or from a few words about how
// they look. Saved as AGENT_FILES_ROOT/models/<name>.glb, like the models other tools make.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { buildBlockyCharacter, pngSize } from "@/model3d/blocky-character";
import { glbJsonRange, gltfNames } from "@/model3d/bones";
import { type CharacterLook, drawSkin, lookProblems } from "@/model3d/draw-skin";
import { hasSlimArms, readSkin } from "@/model3d/skin-face";
import { renameWithRetry } from "@/services/storage/server/files";
import { modelName, modelTarget } from "./model-tool";
import { type ToolSource, toolSourceFile } from "./tool-source";

/** A skin is a few KB; a picture far larger is something else. */
const MAX_SKIN_BYTES = 4 * 1024 * 1024;
export type CharacterInput = ToolSource & { name: string; look?: unknown; slim?: boolean; replace: boolean };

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

export async function makeCharacter(input: CharacterInput, filesRoot: string) {
	const { name, look, slim, replace, ...source } = input;
	if (!modelName.test(name)) throw new Error("Pass a name of 1 to 64 letters, digits, - or _.");
	const given = source.file !== undefined || source.media !== undefined;
	if (given && look !== undefined) throw new Error("Pass a skin (path, or projectId and media) or look, not both.");
	const problems = given ? [] : lookProblems(look ?? {});
	if (problems.length) throw new Error(problems.join("; "));
	const { png, label } = given ? await skinBytes(source, filesRoot) : { png: drawSkin((look ?? {}) as CharacterLook), label: "look" };
	const target = await modelTarget({ name, replace, filesRoot }).catch((error: Error) => { throw new Error(error.message.replace("Pass --replace", "Pass replace: true").replace("another --name", "another name")); });
	const picture = readSkin(png), thin = slim ?? (picture !== null && hasSlimArms(picture));
	const glb = buildBlockyCharacter(png, { slim: thin });
	const staged = `${target.file}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(staged, glb);
		await renameWithRetry(staged, target.file);
	} finally {
		await fs.rm(staged, { force: true });
	}
	const { from, to } = glbJsonRange(glb);
	return {
		model: target.relative, source: label, slim: thin, bytes: glb.length, parts: gltfNames(glb.subarray(from, to)),
		asset: { path: target.relative, type: "model" as const, name },
	};
}
