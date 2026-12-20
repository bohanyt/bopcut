"use client";

// Make a cover: a new scene with the clean frame at the playhead and two lines of text, open and ready to
// change and to save as a picture (Export). When the server has the subject cutout, the subject is cut out
// meanwhile and put in with an outline, over a blurred and darker picture.
import { toast } from "sonner";
import { CoverSubjectCommand, AddCoverCommand } from "@/commands/scene";
import type { EditorCore } from "@/core";
import { loadClipTool, runClipTool, safeFileName, useClipTools } from "@/editing/clip-tool";
import { getBrowserTranslator } from "@/i18n/browser";
import { type MediaFile, wholeMediaFile } from "@/media/media-file";
import { readFrameImage } from "@/timeline/freeze-frame-action";
import { sceneCanvas } from "@/timeline/mixes";
import type { TScene } from "@/timeline";
import type { ImageElement, TimelineElement } from "@/timeline/types";
import { coverSubject, opaqueBox, type Size, type SubjectBox, WIDE_COVER } from "./layout";
import { type CoverPicture, coverScene, withCoverSubject } from "./scene";
import { coverSource } from "./source";

/** Finds the subject in a picture with a transparent background: where it is opaque, and the picture's size. */
export async function readSubjectBox(file: MediaFile): Promise<{ size: Size; box: SubjectBox | null }> {
	const bitmap = await createImageBitmap(await wholeMediaFile(file));
	try {
		const share = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
		const small = { width: Math.max(1, Math.round(bitmap.width * share)), height: Math.max(1, Math.round(bitmap.height * share)) };
		const ctx = new OffscreenCanvas(small.width, small.height).getContext("2d", { willReadFrequently: true });
		if (!ctx) throw new Error("The cutout could not be read");
		ctx.drawImage(bitmap, 0, 0, small.width, small.height);
		return { size: { width: bitmap.width, height: bitmap.height }, box: opaqueBox(ctx.getImageData(0, 0, small.width, small.height).data, small) };
	} finally {
		bitmap.close();
	}
}

const isPicture = (element: TimelineElement): element is ImageElement => element.type === "image";
let making = false;

export type CoverDeps = { readFrame?: typeof readFrameImage; readBox?: typeof readSubjectBox; fetchImpl?: typeof fetch };

/** Makes a cover of the frame at the playhead, in the open scene's frame or (`wide`) in 16:9, and opens it. */
export async function makeCover(editor: EditorCore, { wide = false, readFrame = readFrameImage, readBox = readSubjectBox, fetchImpl }: { wide?: boolean } & CoverDeps = {}): Promise<void> {
	const t = getBrowserTranslator();
	const scene = editor.scenes.getActiveSceneOrNull();
	const project = editor.project.getActiveOrNull();
	if (!scene || !project || making) return;
	const source = coverSource({
		scenes: editor.scenes.getScenes(), tracks: scene.tracks, at: editor.playback.getCurrentTime(), assets: editor.media.getAssets(),
		selected: editor.selection.getSelectedElements(),
	});
	if (!source) {
		toast.info(t("cover.nothing"), { duration: 8000 });
		return;
	}
	const scenes = editor.scenes.getScenes();
	const canvas = wide ? WIDE_COVER : sceneCanvas({ scenes, sceneId: scene.id, projectCanvas: project.settings.canvasSize });
	let cover: TScene;
	making = true;
	try {
		const picture = await pictureOf(editor, source, readFrame).catch((error) => {
			console.error("The cover's frame could not be read:", error);
			return null;
		});
		if (editor.project.getActiveOrNull()?.metadata.id !== project.metadata.id) return;
		if (!picture) {
			toast.error(t("cover.readFailed"));
			return;
		}
		const taken = new Set(editor.scenes.getScenes().map(({ name }) => name));
		let name = t("cover.sceneName");
		for (let number = 2; taken.has(name); number++) name = `${t("cover.sceneName")} ${number}`;
		cover = coverScene({ name, canvas, picture, lines: [t("cover.line1"), t("cover.line2")] });
		editor.command.execute({ command: new AddCoverCommand(cover) });
		await editor.scenes.switchToScene({ sceneId: cover.id });
		const [first] = cover.tracks.overlay;
		editor.selection.setSelectedElements({ elements: [{ trackId: first.id, elementId: first.elements[0].id }] });
	} finally {
		making = false;
	}
	await loadClipTool("cutout", fetchImpl);
	const canCut = useClipTools.getState().cutout === true;
	toast.success(t("mixes.copied", { name: cover.name }), { duration: 8000, description: `${t("cover.madeDetail")}${canCut ? "" : ` ${t("cover.noTool")}`}` });
	const [behind] = cover.tracks.main.elements;
	if (canCut) void cutSubject(editor, { sceneId: cover.id, canvas, clip: { trackId: cover.tracks.main.id, elementId: behind.id }, readBox, fetchImpl });
}

/** The picture in Media: a picture clip's own file, or the video's frame saved as one. */
async function pictureOf(editor: EditorCore, { name, asset, seconds }: NonNullable<ReturnType<typeof coverSource>>, readFrame: typeof readFrameImage): Promise<CoverPicture | null> {
	if (seconds === undefined) return { mediaId: asset.id, name, width: asset.width, height: asset.height };
	const session = editor.media.startImport();
	if (!session || !asset.file) return null;
	const png = await readFrame({ file: asset.file, time: seconds });
	const title = `${safeFileName(name)} ${getBrowserTranslator()("cover.sceneName").toLowerCase()} ${seconds.toFixed(2)}s`;
	const still = await editor.media.importFile({ session, file: new File([png], `${title}.png`, { type: "image/png" }), ratchetFps: false });
	return still ? { mediaId: still.id, name: title, width: still.width, height: still.height } : null;
}

type CutoutAnswer = { cutout: string; duration?: number };

/** Cuts the subject out of the cover's picture and puts it in, in one Undo step, also when another scene is open by then. */
function cutSubject(editor: EditorCore, { sceneId, canvas, clip, readBox, fetchImpl }: {
	sceneId: string; canvas: Size; clip: { trackId: string; elementId: string }; readBox: typeof readSubjectBox; fetchImpl?: typeof fetch;
}) {
	const t = getBrowserTranslator();
	return runClipTool<CutoutAnswer>({
		editor, clip, sceneId, tool: "cutout", t, fetchImpl, accepts: isPicture,
		files: (answer, name) => [{ path: answer.cutout, name: `${name} · ${t("cutout.part")}`, fileName: `${safeFileName(name)} ${t("cutout.part")}.png`, type: "image/png" }],
		command: async ([cutout]) => {
			const file = editor.media.getAssets().find(({ id }) => id === cutout.mediaId)?.file;
			const { size, box } = file ? await readBox(file) : { size: canvas, box: null };
			const place = coverSubject({ canvas, cut: size, box });
			return place && new CoverSubjectCommand({
				sceneId,
				change: (tracks) => withCoverSubject({ tracks, pictureId: clip.elementId, canvas, cutout: { ...cutout, ...size }, place, trackName: t("cover.subjectTrack") }),
			});
		},
		texts: () => ({
			running: t("cover.cutting"), done: t("cover.subjectDone"), nothing: t("cover.noSubject"), changed: t("cover.changed"), cancelled: t("cutout.cancelled"),
			failed: t("cutout.failed"), failedDetail: t("cover.failedDetail"), failedServer: t("separate.failedServer"), failedImport: t("cutout.failedImport"),
		}),
	});
}
