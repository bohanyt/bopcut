"use client";

import { Focus, Move3d, Orbit, Rotate3d, Scale3d, Video } from "lucide-react";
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
	{ tool: "move", action: "scene3d-move", Icon: Move3d, labelKey: "scene3d.move" },
	{ tool: "turn", action: "scene3d-turn", Icon: Rotate3d, labelKey: "scene3d.turn" },
	{ tool: "scale", action: "scene3d-scale", Icon: Scale3d, labelKey: "scene3d.scale" },
] as const satisfies readonly { tool: SceneTool; action: TActionWithOptionalArgs; Icon: typeof Move3d; labelKey: StaticMessageKey }[];

const TOUCH = "pointer-coarse:h-10 pointer-coarse:min-w-10";

/** Under the picture of an open 3D scene: what the handles do, and looking around without changing the camera. */
export function Scene3dBar() {
	const inSpace = useEditor((e) => is3dScene(e.scenes.getActiveSceneOrNull()));
	return inSpace ? <Bar /> : null;
}

function Bar() {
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
	const hint: StaticMessageKey | null = object && !hasPlace(object) ? "scene3d.noPlace" : object && object === looking && !isFree ? "scene3d.lookingThrough" : null;

	useActionHandler("scene3d-move", () => setTool("move"), undefined);
	useActionHandler("scene3d-turn", () => setTool("turn"), undefined);
	useActionHandler("scene3d-scale", () => setTool("scale"), undefined);
	useActionHandler("scene3d-free-view", () => toggleFreeView(editor), undefined);
	useActionHandler("scene3d-frame", () => frameInFreeView(editor), undefined);

	return (
		<div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-2 pt-2" data-scene3d-bar>
			<div role="group" aria-label={t("scene3d.handles")} className="flex items-center gap-0.5">
				{TOOLS.map(({ tool: each, action, Icon, labelKey }) => {
					const isOn = (onlyMoves ? "move" : tool) === each;
					return (
						<IconTooltip key={each} label={t(labelKey)} action={action}>
							<Button
								variant="ghost" size="icon" aria-label={t(labelKey)} aria-pressed={isOn} disabled={onlyMoves && each !== "move"}
								className={cn("pointer-coarse:size-10", isOn && "bg-accent text-accent-foreground")} onClick={() => setTool(each)}
							>
								<Icon />
							</Button>
						</IconTooltip>
					);
				})}
			</div>
			{hint && <p className="text-muted-foreground min-w-40 flex-1 text-xs" role="status">{t(hint)}</p>}
			<div role="group" aria-label={t("scene3d.freeView")} className="ml-auto flex flex-wrap items-center justify-end gap-1">
				<IconTooltip label={t("scene3d.frame")} action="scene3d-frame">
					<Button variant="ghost" size="icon" aria-label={t("scene3d.frame")} className="pointer-coarse:size-10" onClick={() => frameInFreeView(editor)}>
						<Focus />
					</Button>
				</IconTooltip>
				{isFree && (
					<IconTooltip label={t("scene3d.useForCameraHint")}>
						<Button variant="outline" size="sm" className={TOUCH} onClick={() => giveCameraFreeView(editor)}>
							<Video />
							{t("scene3d.useForCamera")}
						</Button>
					</IconTooltip>
				)}
				<IconTooltip label={t(isFree ? "scene3d.backToCameraHint" : "scene3d.freeViewHint")} action="scene3d-free-view">
					<Button
						variant={isFree ? "default" : "outline"} size="sm" aria-pressed={isFree} className={cn(TOUCH, isFree && "bg-amber-500 text-black hover:bg-amber-400")}
						onClick={() => toggleFreeView(editor)} data-free-view-toggle
					>
						<Orbit />
						{t(isFree ? "scene3d.backToCamera" : "scene3d.freeView")}
					</Button>
				</IconTooltip>
			</div>
		</div>
	);
}
