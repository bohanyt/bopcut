"use client";

import { useMemo } from "react";
import { Check, ChevronDown, CopyPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CopyMixCommand } from "@/commands/scene";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { TCanvasSize } from "@/project/types";
import { getUserScenes } from "@/timeline/compound";
import { mixCanvas } from "@/timeline/mixes";
import type { TScene } from "@/timeline/types";
import { dimensionToAspectRatio } from "@/utils/geometry";

/** "16:9", or the size itself when the ratio has no short form (1279 × 720). */
export function aspectLabel(canvas: TCanvasSize): string {
	const ratio = dimensionToAspectRatio(canvas);
	return ratio.split(":").some((part) => Number(part) > 50) ? `${canvas.width} × ${canvas.height}` : ratio;
}

/** A new scene name from `base`: "Short (copy)", then "Short (copy) 2" while taken. */
export function copyName(base: string, scenes: TScene[]): string {
	const taken = new Set(scenes.map(({ name }) => name));
	if (!taken.has(base)) return base;
	let number = 2;
	while (taken.has(`${base} ${number}`)) number += 1;
	return `${base} ${number}`;
}

/**
 * The Mixes of the project (its scenes, each one cut of the same media) beside the project name:
 * the open one's aspect ratio (and name, once there are several), a list to switch between them,
 * and a copy of the open one with its own frame, for a 9:16 cut next to a 16:9 one.
 */
export function MixSwitcher() {
	const { t } = useI18n();
	const editor = useEditor();
	const scenes = useEditor((e) => e.scenes.getScenes());
	const open = useEditor((e) => e.project.getActiveMix());
	const projectCanvas = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null);
	const mixes = useMemo(() => getUserScenes({ scenes }), [scenes]);
	if (!open || !projectCanvas) return null;
	const several = mixes.length > 1;

	const switchTo = (sceneId: string) => {
		if (sceneId === open.id) return;
		void editor.scenes.switchToScene({ sceneId }).catch((error) => console.error("Failed to switch scene:", error));
	};
	const duplicate = async () => {
		const command = new CopyMixCommand(open.id, copyName(t("mixes.copyName", { name: open.name }), scenes));
		editor.command.execute({ command });
		const id = command.getMixId();
		if (!id) return;
		await editor.scenes.switchToScene({ sceneId: id }).catch((error) => console.error("Failed to switch scene:", error));
		toast.success(t("mixes.copied", { name: editor.scenes.getActiveSceneOrNull()?.name ?? "" }), { description: t("mixes.copiedDetail") });
	};

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="sm" className="h-8 min-w-0 shrink gap-1 px-2" aria-label={t("mixes.switch")} data-mix-switcher>
					{several && <span className="hidden max-w-[10rem] truncate sm:inline">{open.name}</span>}
					<span className="text-muted-foreground text-xs tabular-nums">{aspectLabel(mixCanvas(open, projectCanvas))}</span>
					<ChevronDown className="size-3.5 opacity-60" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="max-w-[min(20rem,calc(100vw-2rem))]">
				{mixes.map((mix) => (
					<DropdownMenuItem key={mix.id} onSelect={() => switchTo(mix.id)} data-mix={mix.id}>
						<Check className={mix.id === open.id ? undefined : "invisible"} />
						<span className="min-w-0 flex-1 truncate">{mix.name}</span>
						<span className="text-muted-foreground ml-3 text-xs tabular-nums">{aspectLabel(mixCanvas(mix, projectCanvas))}</span>
					</DropdownMenuItem>
				))}
				<DropdownMenuSeparator />
				<DropdownMenuItem onSelect={() => void duplicate()} data-mix-copy>
					<CopyPlus />
					{t("mixes.copy")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
