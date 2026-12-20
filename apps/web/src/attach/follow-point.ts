// Putting the person's clip on a point of a video's picture, and what they are told about it.
import { toast } from "sonner";
import { TracksSnapshotCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { MediaFile } from "@/media/media-file";
import { useFacePick } from "@/reframe/components/face-pick";
import { openGray } from "@/reframe/read-frames";
import { type GraySource, pointedAt, trackThrough } from "@/reframe/track-through";
import { formatTime } from "@/retrieval/time";
import type { ElementRef, SceneTracks } from "@/timeline";
import { type MediaTime, mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { ready } from "./actions";
import { elementsById } from "./follow";
import { useClipPick } from "./pick";
import { usePointPick } from "./point-pick";
import { keptUntil, pointNow, pointTimes, type PointFollowed, type PointPick, timedAs, waitingAt, withoutPoint, withPoint } from "./point-plan";
import { clipLabel } from "./targets";

/** Why a clip was not put on a point; nothing changed then. `stopped`: by the person. */
export type PointFailure = "gone" | "loop" | "tooSmall" | "no-media" | "no-detail" | "lost" | "stopped";
/** With the point out of sight for more of the time than this, it was not the point that was meant. */
const MOSTLY = 0.9;

const change = (editor: EditorCore, label: "history.followPoint" | "history.stopFollowing", before: SceneTracks, after: SceneTracks) =>
	editor.command.named(label, () => editor.command.execute({ command: new TracksSnapshotCommand({ before, after, ripples: false }) }));

/**
 * Looks for the point in the video, frame by frame both ways from the moment of the pick, and puts the clip on it
 * (one undo step). `again`: the clip follows a point of this video, and is put back on it from where it was lost.
 */
export async function followPoint(editor: EditorCore, { signal, onProgress, open = openGray, ...asked }: Omit<PointPick, "keep" | "since"> & {
	signal?: AbortSignal; onProgress?: (done: number, total: number) => void; open?: (file: MediaFile) => Promise<GraySource>;
}): Promise<({ ok: true } & Omit<PointFollowed, "tracks">) | { ok: false; reason: PointFailure }> {
	const refused = (reason: PointFailure) => ({ ok: false as const, reason });
	const { id: sceneId, tracks } = editor.scenes.getActiveScene();
	const { fps } = editor.project.getActive().settings;
	const clips = elementsById(tracks);
	const follower = clips.get(asked.follower), video = clips.get(asked.video);
	const asset = video?.type === "video" ? editor.media.getAssets().find(({ id }) => id === video.mediaId) : undefined;
	if (!asset?.file || !asset.width || !asset.height) return refused("no-media");
	const pick: PointPick = { ...asked, ...(asked.again && follower && { keep: keptUntil(follower, asked.at, fps) }) };
	const media = { width: asset.width, height: asset.height }, canvas = editor.project.getCanvasSize();
	// Picked again after a loss it is the point that was lost, which a click does not hit exactly.
	const lostAt = asked.again && follower ? waitingAt(follower, asked.at)?.from : undefined;
	const known = lostAt !== undefined && lostAt === pick.keep && lostAt >= video!.startTime ? pointNow({ follower: follower!, video: video!, at: lostAt, media, canvas }) : undefined;
	const times = pointTimes({ tracks, pick, fps });
	if (!times) return refused("gone");

	let found: Awaited<ReturnType<typeof trackThrough>>;
	let source: GraySource | undefined;
	try {
		source = await open(asset.file);
		if (known) {
			const { x, y, scale, turn } = await pointedAt({ source, known: { at: times.sourceOf(lostAt!), point: known }, at: times.sourceOf(times.at), point: pick.point, signal });
			[pick.point, pick.since] = [{ x, y }, { scale, turn }];
		}
		found = await trackThrough({ source, before: times.before.map(times.sourceOf), at: times.sourceOf(times.at), after: times.after.map(times.sourceOf), point: pick.point, signal, onProgress });
	} catch (error) {
		if (signal?.aborted) return refused("stopped");
		throw error;
	} finally {
		source?.close();
	}
	// Stopped as the last frames came in: nothing changes.
	if (signal?.aborted) return refused("stopped");
	if (typeof found === "string") return refused(found);

	// The clips may have changed meanwhile: they are taken as they are now, unless the point was looked for at other moments.
	const scene = editor.scenes.getActiveScene();
	if (scene.id !== sceneId || timedAs(scene.tracks, pick) !== timedAs(tracks, pick)) return refused("gone");
	const seen = [
		...found.before.map((at, i) => ({ ...at, time: times.before[i] })),
		{ ...pick.point, time: times.at, lost: false },
		...found.after.map((at, i) => ({ ...at, time: times.after[i] })),
	];
	const done = withPoint({ tracks: scene.tracks, pick, seen, media, canvas });
	if (typeof done === "string") return refused(done);
	const { tracks: after, ...result } = done;
	if (result.lostShare > MOSTLY) return refused("lost");
	change(editor, "history.followPoint", scene.tracks, after);
	return { ok: true, ...result };
}

const FAILURES = {
	gone: "attach.point.gone", loop: "attach.loop", tooSmall: "attach.tooSmall", "no-media": "attach.point.noMedia",
	"no-detail": "attach.point.noDetail", lost: "attach.point.lostAtOnce", stopped: "attach.point.stopped",
} as const satisfies Record<PointFailure, string>;

/** The one under way: the next pick, Escape or the message's Cancel stops it. */
let running: AbortController | null = null;

/** `followPoint` with what the person sees of it: how far it is, what came of it, and where the point was lost. */
export async function runFollowPoint(editor: EditorCore, pick: Omit<PointPick, "keep" | "since">): Promise<void> {
	const t = getBrowserTranslator();
	running?.abort();
	const controller = new AbortController();
	running = controller;
	const clips = elementsById(editor.scenes.getActiveScene().tracks);
	const nameOf = (id: string) => { const clip = clips.get(id); return clip ? clipLabel(clip) : ""; };
	const stopOnEscape = (event: KeyboardEvent) => {
		// While something else waits for a click, Escape ends that one.
		if (event.key !== "Escape" || controller.signal.aborted || usePointPick.getState().waiting || useClipPick.getState().waiting || useFacePick.getState().clip) return;
		event.stopImmediatePropagation();
		controller.abort();
	};
	const cancel = { label: t("common.cancel"), onClick: () => controller.abort() };
	const id = toast.loading(t("attach.point.following", { percent: 0 }), { action: cancel });
	let shown = 0;
	window.addEventListener("keydown", stopOnEscape, true);
	try {
		const result = await followPoint(editor, {
			...pick, signal: controller.signal,
			onProgress: (done, total) => {
				const percent = Math.floor((100 * done) / total);
				if (controller.signal.aborted || percent === shown) return;
				shown = percent;
				toast.loading(t("attach.point.following", { percent }), { id, action: cancel });
			},
		});
		if (!result.ok) {
			const message = t(FAILURES[result.reason], { name: nameOf(pick.video) });
			(result.reason === "stopped" ? toast.info : toast.error)(message, { id, action: undefined });
			return;
		}
		const replaced = result.replaced ? t("attach.point.replaced") : undefined;
		const followed = [t("attach.point.done", { name: nameOf(pick.follower), keys: result.keys }), replaced].filter(Boolean).join(" ");
		const [first] = result.lost;
		if (!first) toast.success(followed, { id, action: undefined });
		else toast.warning(t("attach.point.lostAt", { time: formatTime(first.from / TICKS_PER_SECOND) }), {
			id, description: followed, duration: 10_000, action: { label: t("attach.point.show"), onClick: () => showMoment(editor, first.from) },
		});
	} catch (error) {
		toast.error(t("attach.point.noMedia"), { id, action: undefined, description: error instanceof Error ? error.message : String(error) });
	} finally {
		window.removeEventListener("keydown", stopOnEscape, true);
		if (running === controller) running = null;
	}
}

/** The playhead at a moment of the timeline. */
export const showMoment = (editor: EditorCore, ticks: number): void => {
	editor.playback.pause();
	editor.playback.seek({ time: mediaTime({ ticks: Math.round(ticks) }) });
};

/** The clip follows its point no more: it stays where it is seen at the playhead. */
export function stopFollowing(editor: EditorCore, clip: ElementRef): void {
	const [free] = ready(editor, [clip]);
	const { tracks, space } = editor.scenes.getActiveScene();
	const element = free && elementsById(tracks).get(free.elementId);
	if (!element?.attachedTo) return;
	const time = Math.max(element.startTime, Math.min(editor.playback.getCurrentTime(), element.startTime + element.duration)) as MediaTime;
	change(editor, "history.stopFollowing", tracks, withoutPoint({ tracks, id: element.id, time, space: space === "3d" }));
}
