import type { ReactNode } from "react";
import { useI18n } from "@/i18n/provider";
import { HugeiconsIcon } from "@hugeicons/react";
import { Settings05Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { aspectLabel, useMixMenu } from "@/components/editor/mix-switcher";
import { formatDuration } from "@/components/editor/panels/assets/views/media-duration";
import { useEditor } from "@/editor/use-editor";
import { frameRateToFloat } from "@/fps/utils";
import { mixCanvas } from "@/timeline/mixes";
import { TICKS_PER_SECOND } from "@/wasm";

/**
 * With nothing selected: the open scene's frame and the timeline's length, and Change frame, which opens the
 * frame menu beside the project name (#1737).
 */
export function ProjectFrameSummary() {
	const { t } = useI18n();
	const mix = useEditor((e) => e.project.getActiveMix());
	const settings = useEditor((e) => e.project.getActiveOrNull()?.settings ?? null);
	const length = useEditor((e) => e.timeline.getTotalDuration());
	if (!mix || !settings) return null;
	const canvas = mixCanvas(mix, settings.canvasSize);
	const fps = Math.round(frameRateToFloat(settings.fps) * 100) / 100;
	// The ratio, then the size; a ratio with no short form is the size already.
	const ratio = aspectLabel(canvas);
	const size = `${canvas.width} × ${canvas.height}`;
	return (
		<div data-project-frame className="flex flex-col items-center gap-1.5 text-center text-sm">
			<p className="tabular-nums">{t("properties.projectFrame", { frame: ratio === size ? size : `${ratio} · ${size}`, fps })}</p>
			<p className="text-muted-foreground tabular-nums">{t("properties.projectLength", { time: length > 0 ? formatDuration({ duration: length / TICKS_PER_SECOND }) : "0:00" })}</p>
			<Button variant="outline" size="sm" className="mt-1" onClick={(event) => useMixMenu.setState({ open: true, returnTo: event.currentTarget })}>{t("properties.changeFrame")}</Button>
		</div>
	);
}

export function EmptyView({ children }: { children?: ReactNode } = {}) {
	const { t } = useI18n();
	return (
		<div className="bg-background flex h-full flex-col items-center justify-center gap-3 p-4">
			<HugeiconsIcon
				icon={Settings05Icon}
				className="text-muted-foreground/75 size-10"
				strokeWidth={1}
			/>
			<div className="flex flex-col gap-2 text-center">
				<p className="text-lg font-medium ">{t("properties.empty")}</p>
				<p className="text-muted-foreground text-sm text-balance">
					{t("properties.emptyHint")}
				</p>
			</div>
			{children}
		</div>
	);
}
