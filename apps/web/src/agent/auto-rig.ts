// A skeleton for a 3D model through an optional rigging tool the person installs (BOPENCUT_AUTO_RIG). bopcut
// ships no model for it. The command reads the model in its own format and writes a GLB with bones and skin
// weights, which is checked and saved as AGENT_FILES_ROOT/models/<name>.glb. Each bone is then a part of the
// 3D clip (model3d/parts.ts), to pose and keyframe like any other. The source model is never changed.
import { promises as fs } from "node:fs";
import path from "node:path";
import { MODEL_EXTENSIONS, modelFormat, type ModelFormat } from "@/media/media-utils";
import { MODEL_HAS_BONES, modelBones } from "@/model3d/bones";
import { checkModelFile } from "@/model3d/check-file";
import { Cancelled } from "@/retrieval/jobs";
import { runHeavyTool, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, type Runner } from "@/retrieval/server";
import { MAX_MODEL_BYTES, modelName, modelTarget, readMadeModel, saveModel } from "./model-tool";
import { hasOneSource, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";

export const AUTO_RIG_MISSING = "Set BOPENCUT_AUTO_RIG to a rigging command first (see AGENT.md, a skeleton for a 3D model).";

export type AutoRigInput = ToolSource & {
	/** Names the file: models/<name>.glb. */
	name: string;
	replace: boolean;
};

/** Refuses a model that would not load, and a glTF one that has a skeleton. */
async function checkSource(file: string, format: ModelFormat) {
	const bytes = await fs.readFile(file);
	await checkModelFile(new File([bytes], path.basename(file)));
	if ((format === "glb" || format === "gltf") && modelBones(bytes, format).count > 0) throw new Error(MODEL_HAS_BONES);
}

/**
 * Gives a 3D model a skeleton with the configured command (BOPENCUT_AUTO_RIG), called as
 * `<BOPENCUT_AUTO_RIG> --in IN.<the model's own extension> --out OUT.glb`. A glTF model that has one already
 * is refused. A failed, cancelled or timed-out run, or a result without bones, leaves an earlier file of the
 * same name as it was.
 */
export async function autoRigCommand(input: AutoRigInput, filesRoot: string, signal: AbortSignal, {
	setting = process.env.BOPENCUT_AUTO_RIG, runner = runHeavyTool,
}: { setting?: string; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[] } = {}) {
	if (!modelName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	const tool = setting?.trim() ? commandFromSetting(setting, "") : [];
	if (!tool[0]) throw new Error(AUTO_RIG_MISSING);
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");

	const source = await toolSourceFile(input, filesRoot);
	const format = modelFormat(source.file);
	if (!format) throw new Error(`${source.label} is not a 3D model (${MODEL_EXTENSIONS.map((extension) => `.${extension}`).join(", ")}).`);
	const { size } = await fs.stat(source.file);
	if (size > MAX_MODEL_BYTES) throw new Error(`${source.label} has ${Math.round(size / 1024 / 1024)} MB, more than ${MAX_MODEL_BYTES / 1024 / 1024} MB.`);
	const target = await modelTarget({ name: input.name, replace: input.replace, filesRoot });
	// --replace makes an earlier result again; it never puts one over the model it is made from.
	if (await fs.realpath(target.file).catch(() => null) === await fs.realpath(source.file)) {
		throw new Error(`${target.relative} is the model to give a skeleton: choose another --name, so it is kept.`);
	}
	await checkSource(source.file, format);

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		// A copy, so the tool never writes beside (or into) the person's file.
		const model = path.join(scratch, `in${path.extname(source.file).toLowerCase()}`), made = path.join(scratch, "rigged.glb");
		await fs.copyFile(source.file, model);
		try {
			await runner(tool[0], [...tool.slice(1), "--in", model, "--out", made], active, filesRoot);
		} catch (error) {
			if (error instanceof Cancelled || active.aborted) throw error;
			throw toolFailure(tool[0], error, "rigging command", "BOPENCUT_AUTO_RIG");
		}
		const rigged = await readMadeModel(made, "rigging command");
		const bones = modelBones(rigged, "glb");
		if (bones.count === 0) throw new Error("The rigging command wrote a model without a skeleton bound to its meshes.");
		await saveModel(made, target.file, active);
		return {
			model: target.relative, source: source.label, bones: bones.count, boneNames: bones.names, bytes: rigged.byteLength,
			asset: { path: target.relative, type: "model" as const, name: input.name },
		};
	});
}
