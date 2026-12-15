// A 3D model from one picture through an optional tool the person installs (BOPENCUT_IMAGE_TO_3D). bopcut
// ships no model. ffmpeg turns the picture (or a video's frame) into a PNG, the command writes a GLB, and
// the GLB is checked as an imported model is (model3d/check-file.ts) before it is saved as
// AGENT_FILES_ROOT/models/<name>.glb, ready to go on the timeline as a 3D clip.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { checkModelFile } from "@/model3d/check-file";
import { Cancelled } from "@/retrieval/jobs";
import { runProcess, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { exists, hasOneSource, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { agentFilesFolder, relativeOut } from "./voice";

export const modelName = /^[\w-]{1,64}$/;
/** The largest model the command may write (the editor loads it whole). */
export const MAX_MODEL_BYTES = 256 * 1024 * 1024;
const GLB_MAGIC = 0x46546c67; // "glTF"

export type ImageTo3dInput = ToolSource & {
	/** Names the file: models/<name>.glb. */
	name: string;
	/** For a video: the second of the frame to use (default 0). */
	at?: number;
	replace: boolean;
};

/**
 * Makes a 3D model of a picture, or of a video's frame, with the configured command (BOPENCUT_IMAGE_TO_3D),
 * called as `<BOPENCUT_IMAGE_TO_3D> --in IN.png --out OUT.glb`. A failed, cancelled or timed-out run, or a
 * model that would not load, leaves an earlier file of the same name as it was.
 */
export async function imageTo3dCommand(input: ImageTo3dInput, filesRoot: string, signal: AbortSignal, {
	setting = process.env.BOPENCUT_IMAGE_TO_3D, runner = runProcess, ffmpeg = toolsFromEnv().ffmpeg,
}: { setting?: string; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[] } = {}) {
	if (!modelName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	const tool = setting?.trim() ? commandFromSetting(setting, "") : [];
	if (!tool[0]) throw new Error("Set BOPENCUT_IMAGE_TO_3D to an image to 3D command first (see AGENT.md, 3D models from a picture).");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	if (input.at !== undefined && !(Number.isFinite(input.at) && input.at >= 0)) throw new Error("Pass --at from 0, in seconds of the video.");

	const source = await toolSourceFile(input, filesRoot);
	const { base, folder } = await agentFilesFolder(filesRoot, "models");
	const target = path.join(folder, `${input.name}.glb`);
	if (!input.replace && await exists(target)) {
		throw new Error(`models/${input.name}.glb already exists. Pass --replace to make it again, or choose another --name.`);
	}

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const run = async (command: string[], args: string[], what: string, settingName: string) => {
			try {
				await runner(command[0], [...command.slice(1), ...args], active, filesRoot);
			} catch (error) {
				if (error instanceof Cancelled || active.aborted) throw error;
				throw toolFailure(command[0], error, what, settingName);
			}
		};
		const picture = path.join(scratch, "in.png"), made = path.join(scratch, "model.glb");
		// One frame, with square pixels at the shape it shows.
		await run(ffmpeg, ["-nostdin", "-hide_banner", "-loglevel", "error", ...(input.at ? ["-ss", String(input.at)] : []), "-i", source.file,
			"-map", "0:v:0", "-frames:v", "1", "-vf", "scale=round(iw*sar):ih,setsar=1", "-y", picture], "ffmpeg run that reads the picture", "BOPENCUT_FFMPEG");
		const read = await fs.stat(picture).catch(() => null);
		if (!read?.isFile() || read.size === 0) throw new Error(`No picture in ${source.label}${input.at ? ` at ${input.at} s` : ""}.`);
		await run(tool, ["--in", picture, "--out", made], "image to 3D command", "BOPENCUT_IMAGE_TO_3D");
		const wrote = await fs.stat(made).catch(() => null);
		if (!wrote?.isFile() || wrote.size === 0) throw new Error("The image to 3D command finished without writing a model to --out.");
		if (wrote.size > MAX_MODEL_BYTES) {
			throw new Error(`The image to 3D command wrote ${Math.round(wrote.size / 1024 / 1024)} MB, more than ${MAX_MODEL_BYTES / 1024 / 1024} MB.`);
		}
		const bytes = await fs.readFile(made);
		if (bytes.byteLength < 12 || bytes.readUInt32LE(0) !== GLB_MAGIC) throw new Error("The image to 3D command wrote a file that is not a GLB.");
		// The checks an imported model gets, so it never fails in the preview.
		try {
			await checkModelFile(new File([bytes], "model.glb", { type: "model/gltf-binary" }));
		} catch (error) {
			throw new Error(`The image to 3D command wrote a model that cannot be used: ${error instanceof Error ? error.message : String(error)}.`);
		}
		// Into the files root only now, so a failed or cancelled run leaves the earlier file in place.
		const staged = `${target}.${randomUUID()}.tmp`;
		try {
			await fs.copyFile(made, staged);
			await renameWithRetry(staged, target, active);
		} finally {
			await fs.rm(staged, { force: true });
		}
		const model = relativeOut(base, target);
		return {
			model, source: source.label, ...(input.at !== undefined && { at: input.at }), bytes: bytes.byteLength,
			asset: { path: model, type: "model" as const, name: input.name },
		};
	});
}
