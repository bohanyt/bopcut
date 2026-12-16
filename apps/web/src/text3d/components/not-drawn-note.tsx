import { useI18n } from "@/i18n/provider";

/** Under the Text tab's settings, where the groups that flat text has would be: what 3D text does not draw, and what to use for it. */
export function Text3dNotDrawnNote({ in3dScene }: { in3dScene: boolean }) {
	const { t } = useI18n();
	return (
		<p role="note" data-text-3d-note className="text-muted-foreground border-t px-4 py-3 text-xs">
			{t("text3d.notDrawn")} {t(in3dScene ? "text3d.shadowInScene" : "text3d.shadowHere")}
		</p>
	);
}
