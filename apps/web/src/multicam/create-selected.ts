// Create multicam clip (#1816) from the menu of selected recordings, on the timeline or in Media: they are lined
// up by sound, put in one clip with an angle per camera, and a notice says what was chosen. Only when one of them
// could not be lined up is the person asked first.
import { toast } from "sonner";
import { create } from "zustand";
import { firstClipFps } from "@/commands/timeline/element/insert-element";
import type { EditorCore } from "@/core";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { ElementRef, SceneTracks } from "@/timeline";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { generateUUID } from "@/utils/id";
import { MAX_ANGLES } from "./angles";
import { openAngles } from "./angles-store";
import { type BuiltMulticam, chooseSound, multicamParts } from "./create";
import { type MediaRecording, recordingTracks } from "./from-media";
import { anglesCanFill, inFrameOf, sizeAngles } from "./framing";
import { recordingsIn } from "./line-up-clips";
import { canLineUp, compareRecordings, describeNotes, lineUpNotes, openLineUp, type OpenLineUp } from "./line-up-selected";

/** What the dialog about recordings that are not lined up says, and what it does when the person goes on; null: not open. */
export const useNotLinedUp = create<{ question: { notes: string[]; goOn: () => void } | null }>(() => ({ question: null }));

/** Whether a multicam clip can be made of these clips: two or more recordings, one of them a video. */
export const canCreateMulticam = (tracks: SceneTracks, clips: readonly ElementRef[]): boolean =>
	canLineUp(tracks, clips) && recordingsIn(tracks, clips).some(({ clips: own }) => own.some(({ clip }) => clip.type === "video"));

/** The recordings in `ids` as files of Media, when a multicam clip can be made of them: two or more, only videos and sounds, one of them a video. */
export function mediaForMulticam(editor: EditorCore, ids: readonly string[]): MediaRecording[] | null {
	const assets = editor.media.getAssets();
	const media = ids.flatMap((id): MediaRecording[] => {
		const asset = assets.find((each) => each.id === id);
		return asset?.type === "video" || asset?.type === "audio" ? [{ id, name: asset.name, type: asset.type, duration: asset.duration }] : [];
	});
	return media.length > 1 && media.length === ids.length && media.some(({ type }) => type === "video") ? media : null;
}

/** Puts the clip on the timeline: the recordings are on `tracks`. */
type Create = (made: { tracks: SceneTracks; refs: ElementRef[]; sound: string[] }) => Pick<BuiltMulticam, "compound" | "sceneId" | "angles" | "sound">;

/** Makes the clip of the recordings where `tracks` has them. `notes`: what else the notice says. */
function build({ open, create, tracks, refs, ranges, notes, toastId }: {
	open: OpenLineUp; create: Create; tracks: SceneTracks; refs: ElementRef[]; ranges?: ReadonlyMap<string, number>; notes: string[]; toastId?: string | number;
}): void {
	const { editor, t, hasSound } = open;
	try {
		const { compound, sceneId, angles, sound } = create({ tracks, refs, sound: chooseSound(multicamParts(tracks, refs), { hasSound, ranges }) });
		editor.selection.setSelectedElements({ elements: [compound] });
		if (angles.length > 1) openAngles();
		const title = sound.length === 0 ? t("multicam.readySilent", { count: angles.length })
			: angles.length === 1 ? t("multicam.readyOne", { name: sound.join(", ") }) : t("multicam.ready", { count: angles.length, name: sound.join(", ") });
		// Horizontal cameras in a vertical frame have bars above and below: one press fills it for all of them.
		const inFrame = inFrameOf(editor);
		const content = inFrame.canvas && inFrame.canvas.height > inFrame.canvas.width ? editor.scenes.getScenes().find((scene) => scene.id === sceneId) : undefined;
		const action = content && anglesCanFill(content, inFrame) ? { label: t("landscapeBar.fill"), onClick: () => sizeAngles(editor, sceneId, true) } : undefined;
		toast.success(title, { id: toastId, duration: 12_000, action, description: describeNotes([...notes, ...(angles.length > 1 ? [t("multicam.readyHint")] : [])]) });
	} catch (error) {
		toast.error(t("multicam.failed"), { id: toastId, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	}
}

/** Lines the selected recordings up and puts them in a multicam clip, in one Undo step. */
export async function createMulticamSelected({ editor, clips, fetchImpl }: { editor: EditorCore; clips: readonly ElementRef[]; fetchImpl?: typeof fetch }): Promise<void> {
	const open = openLineUp(editor, clips);
	if (!open) return;
	const recordings = recordingsIn(open.tracks, clips);
	const locked = lockedRefs(open.tracks, recordings.flatMap((each) => each.clips.map(({ clip, track }) => ({ trackId: track.id, elementId: clip.id }))));
	if (locked.length > 0) {
		toastLockedClips(locked.length);
		return;
	}
	await lineUpAndBuild({ open, clips, fetchImpl, create: (made) => editor.timeline.createMulticam(made) });
}

/** Makes a multicam clip of files in Media and puts it at the playhead, in one Undo step: the first video is angle 1. */
export async function createMulticamFromMedia({ editor, mediaIds, fetchImpl }: { editor: EditorCore; mediaIds: readonly string[]; fetchImpl?: typeof fetch }): Promise<void> {
	const media = mediaForMulticam(editor, mediaIds);
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!media || !project || !scene) return;
	const assets = editor.media.getAssets();
	// The first clip on an empty timeline sets its frame rate, as a single video does: the recordings go onto its frames.
	const { overlay, main, audio } = scene.tracks;
	const isEmpty = [main, ...overlay, ...audio].every(({ elements }) => elements.length === 0);
	const firstVideo = assets.find(({ id }) => id === media.find(({ type }) => type === "video")!.id);
	const current = project.settings.fps;
	const fps = (isEmpty && firstClipFps({ asset: firstVideo, current, mediaAssets: assets })) || current;
	const { tracks, refs } = recordingTracks(media, generateUUID);
	const open = openLineUp(editor, refs, { tracks, fps, stillThere: () => mediaForMulticam(editor, mediaIds) !== null });
	if (!open) return;
	const startTime = editor.playback.getCurrentTime();
	await lineUpAndBuild({ open, clips: refs, fetchImpl, create: (made) => editor.timeline.addMulticam({ ...made, fps, startTime, sizeFrom: firstVideo?.id }) });
}

async function lineUpAndBuild({ open, clips, create, fetchImpl }: { open: OpenLineUp; clips: readonly ElementRef[]; create: Create; fetchImpl?: typeof fetch }): Promise<void> {
	const { tracks: asked, tracksNow, first, fps, t } = open;
	const count = multicamParts(asked, clips).angles.length;
	if (count > MAX_ANGLES) {
		toast.info(t("multicam.tooManyAngles", { count, max: MAX_ANGLES }), { duration: 8000 });
		return;
	}
	/** The person decides: the recordings may have been moved by then, so the clip is made of them as they are. */
	const ask = (notes: string[], goOn: (tracks: SceneTracks) => void) => useNotLinedUp.setState({ question: { notes, goOn: () => {
		const tracks = tracksNow();
		if (tracks) goOn(tracks);
		else toast.info(t("lineUp.changed"), { duration: 8000 });
	} } });
	if (!first.anchor || first.others.length === 0) {
		ask(lineUpNotes(first.left.map((each) => ({ ...each, clips: [], by: 0 })), fps, t), (tracks) => build({ open, create, tracks, refs: [...clips], notes: [] }));
		return;
	}
	await compareRecordings({ open, fetchImpl, done: ({ tracks: before, lined, recordings: found }, toastId) => {
		const ranges = new Map(found.flatMap(({ id, range }) => (range === undefined ? [] : [[id, range] as const])));
		const refs = [lined.anchor, ...lined.rows].flatMap((row) => row.clips);
		const unsure = lineUpNotes(lined.rows.filter(({ why }) => why), fps, t);
		const sure = lineUpNotes(lined.rows.filter(({ why }) => !why), fps, t);
		if (unsure.length === 0) {
			build({ open, create, tracks: lined.tracks, refs, ranges, notes: sure, toastId });
			return;
		}
		toast.dismiss(toastId);
		ask(unsure, (tracks) => {
			// The sure ones go into place too, unless something changed while the question was open.
			const same = tracks === before;
			build({ open, create, tracks: same ? lined.tracks : tracks, refs: same ? refs : [...clips], ranges, notes: same ? sure : [] });
		});
	} });
}
