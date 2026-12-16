"use client";

import { Focus, Move, Orbit, Rotate3d, Scaling, Video } from "lucide-react";
import type { TActionWithOptionalArgs } from "@/actions";
import { useActionHandler } from "@/actions/use-action-handler";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { hasPlace } from "@/preview/controllers/scene3d-controller";
import { frameInFreeView, giveCameraFreeView, toggleFreeView } from "@/preview/free-view-actions";
import { useFreeView } from "@/preview/free-view-store";
import { useOpenScene3d } from "@/preview/hooks/use-scene3d";
import { type SceneTool, useSceneTools } from "@/preview/scene3d-tools-store";
import { isSceneClip } from "@/space3d/scene-roles";
import { is3dScene } from "@/timeline/scene3d";
import { cn } from "@/utils/ui";

const TOOLS = [
	{ tool: "move", action: "scene3d-move", Icon: Move, labelKey: "scene3d.move" },
	{ tool: "turn", action: "scene3d-turn", Icon: Rotate3d, labelKey: "scene3d.turn" },
	{ tool: "scale", action: "scene3d-scale", Icon: Scaling, labelKey: "scene3d.scale" },
] as const satisfies readonly { tool: SceneTool; action: TActionWithOptionalArgs; Icon: typeof Move; labelKey: StaticMessageKey }[];

const TOUCH = "pointer-coarse:h-10 pointer-coarse:min-w-10";

/**
 * Of an open 3D scene: what the handles do, and looking around without changing the camera. Under the
 * picture, or `floating` at its sides where the preview is narrow and a bar would take the picture's height.
 */
export function Scene3dBar({ floating = false }: { floating?: boolean }) {
	const inSpace = useEditor((e) => is3dScene(e.scenes.getActiveSceneOrNull()));
	return inSpace ? <Bar floating={floating} /> : null;
}

function Bar({ floating }: { floating: boolean }) {
	const { t } = useI18n();
	const editor = useEditor();
	const isFree = useFreeView((state) => state.view !== null);
	const { tool, setTool } = useSceneTools();
	const scene = useOpenScene3d();
	const only = useEditor((e) => {
		const refs = e.selection.getSelectedElements();
		return refs.length === 1 ? e.timeline.getElementsWithTracks({ elements: refs })[0]?.element : undefined;
	});
	// A camera, a light and the ground have a place, and nothing to turn or scale by hand.
	const onlyMoves = !!only && isSceneClip(only);
	const object = only && scene?.objects.find(({ elementId }) => elementId === only.id);
	const looking = scene?.objects.filter(({ kind }) => kind === "camera").at(-1);
	const hintKey: StaticMessageKey | null = object && !hasPlace(object) ? "scene3d.noPlace" : object && object === looking && !isFree ? "scene3d.lookingThrough" : null;

	useActionHandler("scene3d-move", () => setTool("move"), undefined);
	useActionHandler("scene3d-turn", () => setTool("turn"), undefined);
	useActionHandler("scene3d-scale", () => setTool("scale"), undefined);
	useActionHandler("scene3d-free-view", () => toggleFreeView(editor), undefined);
	useActionHandler("scene3d-frame", () => frameInFreeView(editor), undefined);

	// Where there is nothing to move, turn or scale, why is said in place of the tools.
	const tools = !hintKey && (
		<div role="group" aria-label={t("scene3d.handles")} className={cn("flex gap-0.5", floating && "pointer-events-auto flex-col rounded-lg bg-black/60 p-0.5")}>
			{TOOLS.map(({ tool: each, action, Icon, labelKey }) => {
				const isOn = (onlyMoves ? "move" : tool) === each;
				return (
					<IconTooltip key={each} label={t(labelKey)} action={action}>
						<Button
							variant="ghost" size="sm" aria-label={t(labelKey)} aria-pressed={isOn} disabled={onlyMoves && each !== "move"}
							className={cn("min-w-7 gap-1.5 px-1.5", TOUCH, floating ? "hover:bg-white/20" : "@xl:px-2.5", isOn && (floating ? "bg-white/25" : "bg-accent text-accent-foreground"))}
							onClick={() => setTool(each)}
						>
							<Icon />
							{!floating && <span className="hidden @xl:inline">{t(labelKey)}</span>}
						</Button>
					</IconTooltip>
				);
			})}
		</div>
	);
	const hint = hintKey && <p className={floating ? "rounded-md bg-black/75 px-2 py-1 text-center text-xs" : "text-muted-foreground min-w-0 text-xs leading-tight"} role="status">{t(hintKey)}</p>;
	const frame = (
		<IconTooltip label={t("scene3d.frame")} action="scene3d-frame">
			<Button variant="ghost" size="icon" aria-label={t("scene3d.frame")} className={cn("pointer-coarse:size-10", floating && "hover:bg-white/20")} onClick={() => frameInFreeView(editor)}>
				<Focus />
			</Button>
		</IconTooltip>
	);
	const give = isFree && (
		<IconTooltip label={t("scene3d.useForCameraHint")}>
			<Button variant="outline" size="sm" className={cn(TOUCH, floating && "pointer-events-auto border-white/60 bg-black/75 hover:bg-black")} onClick={() => giveCameraFreeView(editor)}>
				<Video />
				{t("scene3d.useForCamera")}
			</Button>
		</IconTooltip>
	);
	const toggleLabel = t(isFree ? "scene3d.backToCamera" : "scene3d.freeView");
	const toggle = (
		<IconTooltip label={floating ? toggleLabel : t(isFree ? "scene3d.backToCameraHint" : "scene3d.freeViewHint")} action="scene3d-free-view">
			<Button
				variant={floating ? "ghost" : "outline"} size={floating ? "icon" : "sm"} aria-label={toggleLabel}
				className={cn(TOUCH, floating && "pointer-coarse:size-10 hover:bg-white/20", isFree && "border-amber-500 bg-amber-500 text-black hover:bg-amber-400")}
				onClick={() => toggleFreeView(editor)} data-free-view-toggle
			>
				<Orbit />
				{!floating && toggleLabel}
			</Button>
		</IconTooltip>
	);

	if (floating) {
		return (
			<div className="pointer-events-none absolute inset-0 text-white" data-scene3d-bar onPointerDown={(event) => event.stopPropagation()}>
				<div className="absolute inset-y-0 left-1 flex items-center">{tools}</div>
				<div className="absolute inset-y-0 right-1 flex items-center">
					<div role="group" aria-label={t("scene3d.freeView")} className="pointer-events-auto flex flex-col gap-0.5 rounded-lg bg-black/60 p-0.5">{toggle}{frame}</div>
				</div>
				<div className="absolute inset-x-12 bottom-1 flex flex-col items-center gap-1">{hint}{give}</div>
			</div>
		);
	}
	return (
		<div className="@container shrink-0 px-2 pt-2" data-scene3d-bar>
			<div className="flex min-h-7 items-center gap-3 pointer-coarse:min-h-10">
				{tools}
				{hint}
				<div role="group" aria-label={t("scene3d.freeView")} className="ml-auto flex shrink-0 items-center gap-1">{frame}{give}{toggle}</div>
			</div>
		</div>
	);
}
