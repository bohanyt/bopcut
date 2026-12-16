"use client";

// The angles of the multicam clip under the playhead, beside the preview (#1816): a still of what each camera
// saw, and a press shows that one. Below the picture, beside it for a vertical frame, and on a phone in place
// of the buttons that open the panels.
import { useEffect, useMemo, useRef } from "react";
import { Cancel01Icon, CameraVideoIcon, Scissor01Icon, ArrowDataTransferHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useContainerSize } from "@/hooks/use-container-size";
import { useIsMobile } from "@/hooks/use-mobile";
import { useI18n } from "@/i18n/provider";
import { useProxyStore } from "@/services/proxies/client";
import { drawPicture } from "@/timeline/fine-trim-frames";
import type { CompoundElement, TScene } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { previewsReady, startAngleStills } from "../angle-stills";
import { angleOf, angleTracks, heardTracks } from "../angles";
import { closeAngles, openAngles, useAngles } from "../angles-store";
import { chooseAngle, pieceForAngles, shownTime } from "../choose-angle";
import { hasPictureAt, nearestPiece } from "../switch";
import { angleColor } from "@/timeline/components/theme";

type Place = "below" | "beside" | "strip";

const GAP_PX = 6;
const WIDEST_PX = 240;
/** Narrower than this a still says nothing: the picture gives way instead. */
const NARROWEST_PX = 72;
/** What the bar takes of a column beside the picture. */
const BAR_PX = 96;

/** The columns and the width of the tiles (16:9): two rows from five angles on, and the picture stays the largest. */
export function tileLayout({ count, place, room }: { count: number; place: Place; room: { width: number; height: number } }): { columns: number; width: number } {
	const columns = place === "beside" ? (count > 4 ? 2 : 1) : count > 4 ? Math.ceil(count / 2) : Math.max(1, count);
	const rows = Math.max(1, Math.ceil(count / columns));
	const across = place === "beside" ? room.width * 0.4 : room.width;
	const down = place === "beside" ? room.height - BAR_PX : place === "below" ? room.height * 0.25 : Infinity;
	const byWidth = (across - (columns - 1) * GAP_PX) / columns;
	const byHeight = ((down - (rows - 1) * GAP_PX) / rows) * (16 / 9);
	return { columns, width: Math.max(1, Math.floor(Math.min(WIDEST_PX, byWidth, Math.max(NARROWEST_PX, byHeight)))) };
}

/** Whether the open timeline has a multicam clip that shows. */
const hasMulticam = (editor: EditorCore): boolean => {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	return !!tracks && nearestPiece({ tracks, scenes: editor.scenes.getScenes(), time: 0 }) !== null;
};

/** Opens and closes the angles, where the timeline has a multicam clip. On a phone, where the preview's bar has no room for one more, the button is below the preview. */
export function AnglesButton({ className }: { className?: string }) {
	const { t } = useI18n();
	const open = useAngles((state) => state.open);
	const there = useEditor(hasMulticam);
	const isPhone = useIsMobile();
	if (!there || isPhone) return null;
	return (
		<IconTooltip label={t("multicam.angles")}>
			<Button variant="text" className={cn(className, open && "text-primary")} aria-pressed={open} aria-label={t("multicam.angles")} data-angles-button="" onClick={() => (open ? closeAngles() : openAngles())}>
				<HugeiconsIcon icon={CameraVideoIcon} />
			</Button>
		</IconTooltip>
	);
}

/** What the tiles show: changes with the piece under the playhead and with which angles have a picture there, not with every frame. */
function readShown(editor: EditorCore) {
	const shown = pieceForAngles(editor);
	if (!shown) return [null, null, false, ""] as const;
	const { scene, piece, here } = shown;
	const time = shownTime(editor);
	return [scene, piece, here, here ? angleTracks(scene).map((_, index) => Number(hasPictureAt(scene, piece, index + 1, time))).join("") : ""] as const;
}

/** The open angles, or nothing. `room`: the size of the whole preview, whose picture they take some of. */
export function AnglesPanel({ place, room }: { place: Place; room: { width: number; height: number } }) {
	const open = useAngles((state) => state.open);
	return open ? <Shown place={place} room={room} /> : null;
}

function Shown({ place, room }: { place: Place; room: { width: number; height: number } }) {
	const [scene, piece, here, pictures] = useEditor(readShown);
	if (!scene || !piece || room.width === 0) return null;
	return <Angles key={scene.id} {...{ place, room, scene, piece, here, pictures }} />;
}

function Angles({ place, room, scene, piece, here, pictures }: { place: Place; room: { width: number; height: number }; scene: TScene; piece: CompoundElement; here: boolean; pictures: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const whole = useAngles((state) => state.whole);
	const said = useAngles((state) => state.said);
	const playing = useEditor((e) => e.playback.getIsPlaying());
	const assets = useEditor((e) => e.media.getAssets());
	const ready = useProxyStore((state) => state.ready);
	const angles = angleTracks(scene);
	const number = angleOf(scene, piece)?.number;
	const { columns, width } = tileLayout({ count: angles.length, place, room });
	const height = Math.round((width * 9) / 16);
	const density = typeof window === "undefined" ? 1 : Math.min(2, window.devicePixelRatio || 1);
	const pixelHeight = Math.max(1, Math.round(height * density));

	const canvases = useRef(new Map<string, HTMLCanvasElement>());
	useEffect(() => startAngleStills({
		editor, height: pixelHeight, phone: place === "strip",
		draw: (angleId, picture) => {
			const canvas = canvases.current.get(angleId);
			if (canvas) drawPicture(canvas, picture);
		},
	}), [editor, pixelHeight, place]);

	const sound = useMemo(() => heardTracks(scene, (mediaId) => assets.find(({ id }) => id === mediaId)?.hasAudio !== false).map(({ name }) => name).join(", "), [scene, assets]);
	// Read again when a preview gets ready.
	const still = useMemo(() => playing && !!ready && !previewsReady(editor, scene), [playing, ready, editor, scene]);
	const note = !here ? t("multicam.moveToClip") : still ? t("multicam.stills") : null;
	const choice = (isWhole: boolean) => (
		<button
			type="button"
			aria-pressed={whole === isWhole}
			title={t(isWhole ? "multicam.wholePieceHint" : "multicam.cutHereHint")}
			data-angles-whole={isWhole}
			className={cn("rounded-sm px-2 py-1 pointer-coarse:min-h-9 pointer-coarse:px-3", whole === isWhole ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
			onClick={() => useAngles.setState({ whole: isWhole })}
		>
			{t(isWhole ? "multicam.wholePiece" : "multicam.cutHere")}
		</button>
	);

	return (
		<section aria-label={t("multicam.angles")} data-angles={place} className={cn("flex shrink-0 flex-col gap-1.5 text-xs", place === "below" && "px-3 pt-2", place === "beside" && "overflow-y-auto pl-2")}>
			<div className="grid justify-center" style={{ gap: GAP_PX, gridTemplateColumns: `repeat(${columns}, ${width}px)` }}>
				{angles.map(({ id, name }, index) => {
					const shows = here && number === index + 1;
					const empty = here && pictures[index] !== "1";
					return (
						<button
							key={id}
							type="button"
							aria-pressed={shows}
							aria-label={t("multicam.angle", { number: index + 1, name })}
							disabled={!here || empty}
							data-angle-tile={index + 1}
							className="group bg-black relative block overflow-hidden rounded-sm text-left text-white outline-offset-2 disabled:cursor-default"
							style={{ width, height }}
							onClick={(event) => chooseAngle(editor, index + 1, event.altKey ? { whole: true } : {})}
						>
							<canvas
								ref={(canvas) => {
									if (canvas) canvases.current.set(id, canvas);
									else canvases.current.delete(id);
								}}
								// From the height: a new width would empty the canvas, and only a new height draws it again.
								width={Math.max(1, Math.round((pixelHeight * 16) / 9))}
								height={pixelHeight}
								className={cn("size-full", empty && "invisible", !here && "opacity-40")}
							/>
							{empty && <span className="absolute inset-0 grid place-items-center px-1 pb-3 text-center text-[0.625rem] leading-tight text-white/70">{t("multicam.noPicture")}</span>}
							{!shows && !empty && here && (
								<span aria-hidden="true" className="absolute top-1 right-1 hidden rounded-sm bg-black/70 p-0.5 group-hover:block pointer-coarse:hidden">
									<HugeiconsIcon icon={whole ? ArrowDataTransferHorizontalIcon : Scissor01Icon} className="size-3.5" />
								</span>
							)}
							<span className={cn("absolute inset-x-0 bottom-0 flex items-center gap-1 bg-black/60 p-0.5 text-[0.625rem] leading-tight", (empty || !here) && "opacity-60")}>
								<span
									className="min-w-4 rounded-sm border px-0.5 text-center font-bold tabular-nums"
									style={shows ? { backgroundColor: angleColor(index + 1), borderColor: angleColor(index + 1), color: "black" } : { borderColor: angleColor(index + 1) }}
								>
									{index + 1}
								</span>
								<span className="truncate">{name}</span>
							</span>
							{shows && <span aria-hidden="true" className="absolute inset-0 rounded-sm border-3" style={{ borderColor: angleColor(index + 1) }} />}
						</button>
					);
				})}
			</div>
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
				<div role="group" aria-label={t("multicam.choiceDoes")} className="bg-muted flex rounded-md p-0.5">{choice(false)}{choice(true)}</div>
				{note ? <p className="text-muted-foreground min-w-0 flex-1 leading-tight" data-angles-note="">{note}</p>
					: sound && place !== "strip" && <p className="text-muted-foreground min-w-0 flex-1 truncate" title={t("multicam.soundFrom", { name: sound })}>{t("multicam.soundFrom", { name: sound })}</p>}
				<Button variant="text" size="icon" className="ml-auto pointer-coarse:size-9" aria-label={t("multicam.closeAngles")} title={t("multicam.closeAngles")} data-angles-close="" onClick={closeAngles}>
					<HugeiconsIcon icon={Cancel01Icon} />
				</Button>
			</div>
			<p role="status" className="sr-only">{said}</p>
		</section>
	);
}

/** On a phone: the row of `children`, the buttons that open the panels, with one for the angles, which take its place. */
export function PhoneAngles({ children }: { children: React.ReactNode }) {
	const { t } = useI18n();
	const ref = useRef<HTMLDivElement>(null);
	const { width } = useContainerSize({ containerRef: ref });
	const open = useAngles((state) => state.open);
	const there = useEditor(hasMulticam);
	return (
		<div ref={ref} className="shrink-0">
			{open && there ? <AnglesPanel place="strip" room={{ width, height: Infinity }} /> : (
				<div className="flex gap-2">
					{children}
					{there && <Button variant="outline" size="sm" className="flex-1" data-angles-button="" onClick={openAngles}>{t("multicam.angles")}</Button>}
				</div>
			)}
		</div>
	);
}
