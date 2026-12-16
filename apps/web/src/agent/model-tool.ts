// What the optional 3D tools share (image to 3D, automatic rigging): the GLB the command wrote is checked as
// an imported model is (model3d/check-file.ts), then saved as AGENT_FILES_ROOT/models/<name>.glb.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { checkModelFile } from "@/model3d/check-file";
import { renameWithRetry } from "@/services/storage/server/files";
import { exists } from "./tool-source";
import { agentFilesFolder, relativeOut } from "./voice";

export const modelName = /^[\w-]{1,64}$/;
/** The largest model a command may write or read (the editor loads it whole). */
export const MAX_MODEL_BYTES = 256 * 1024 * 1024;
const GLB_MAGIC = 0x46546c67; // "glTF"

/** Where a model of this name goes; refuses a bad name, and one that is taken unless it is replaced. */
export async function modelTarget({ name, replace, filesRoot }: { name: string; replace: boolean; filesRoot: string }) {
	const { base, folder } = await agentFilesFolder(filesRoot, "models");
	const file = path.join(folder, `${name}.glb`);
	if (!replace && await exists(file)) {
		throw new Error(`models/${name}.glb already exists. Pass --replace to make it again, or choose another --name.`);
	}
	return { file, relative: relativeOut(base, file) };
}

/**
 * The GLB `what` (a command) wrote to `file`, checked as an import checks it, so it never fails in the
 * preview. The reasons of a failed check are kept as they are, so the editor shows them in the person's language.
 */
export async function readMadeModel(file: string, what: string): Promise<Buffer<ArrayBuffer>> {
	const wrote = await fs.stat(file).catch(() => null);
	if (!wrote?.isFile() || wrote.size === 0) throw new Error(`The ${what} finished without writing a model to --out.`);
	if (wrote.size > MAX_MODEL_BYTES) {
		throw new Error(`The ${what} wrote ${Math.round(wrote.size / 1024 / 1024)} MB, more than ${MAX_MODEL_BYTES / 1024 / 1024} MB.`);
	}
	const bytes = await fs.readFile(file);
	if (bytes.byteLength < 12 || bytes.readUInt32LE(0) !== GLB_MAGIC) throw new Error(`The ${what} wrote a file that is not a GLB.`);
	await checkModelFile(new File([bytes], "model.glb", { type: "model/gltf-binary" }));
	return bytes;
}

/** Puts a checked model in place in one step, so a failed or cancelled run leaves an earlier file as it was. */
export async function saveModel(made: string, target: string, signal: AbortSignal): Promise<void> {
	const staged = `${target}.${randomUUID()}.tmp`;
	try {
		await fs.copyFile(made, staged);
		await renameWithRetry(staged, target, signal);
	} finally {
		await fs.rm(staged, { force: true });
	}
}
