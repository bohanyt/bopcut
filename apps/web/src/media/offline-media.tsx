"use client";

// Media of the project whose files could not be read stay out of the bin (there is nothing to show or drag).
// They are listed above it, so a bin that looks empty or short says why, and each can be relinked from here.

import { useId, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { pickReplacementMedia } from "@/media/replace-media-picker";
import { hasUnlockedClip, usedMediaKind } from "@/timeline/replace-media";
import { mediaIdsInScenes } from "@/core/managers/media-manager";

/** The missing media (MediaManager.getMissingMedia) above the bin: Retry for all, Relink for each that an unlocked clip shows. */
export function OfflineMedia() {
	const { t } = useI18n();
	const titleId = useId();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	const missing = useEditor((e) => e.media.getMissingMedia());
	const scenes = useEditor((e) => e.scenes.getScenes());
	const entries = useMemo(() => {
		if (missing.length === 0) return [];
		const used = mediaIdsInScenes(scenes);
		return missing.map(({ id, name }) => {
			const kind = usedMediaKind({ scenes, id });
			// Used, but shown by no clip: a LUT.
			return { id, name, kind, locked: kind !== null && !hasUnlockedClip({ scenes, id }), lut: kind === null && used.has(id) };
		});
	}, [missing, scenes]);
	if (!projectId || entries.length === 0) return null;
	return (
		<section data-offline-media aria-labelledby={titleId} className="border-destructive/40 bg-destructive/5 mb-2 flex flex-col gap-1.5 rounded-md border p-2.5 text-xs">
			<div className="flex items-center justify-between gap-2">
				<p id={titleId} className="font-medium">{entries.length === 1 ? t("assets.offline.one") : t("assets.offline.many", { count: entries.length })}</p>
				<Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => void editor.media.retryMissingMedia({ projectId })}>
					{t("common.retry")}
				</Button>
			</div>
			<p className="text-muted-foreground">{t("assets.offline.why")}</p>
			<ul className="flex flex-col gap-1">
				{entries.map(({ id, name, kind, locked, lut }) => (
					<li key={id} data-offline-item={id} className="flex min-h-7 items-center gap-2">
						<span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
						{kind && !locked ? (
							<Button
								type="button" size="sm" variant="ghost" className="h-7 text-xs"
								aria-label={t("assets.offline.relinkName", { name })}
								onClick={() => pickReplacementMedia({ editor, fromId: id, kind, skipMismatched: true })}
							>
								{t("assets.offline.relink")}
							</Button>
						) : (
							// Relinking would change nothing: no clip shows it (a LUT is chosen in its effect), or every one is locked.
							<span className="text-muted-foreground shrink-0">{t(kind ? "assets.offline.locked" : lut ? "assets.offline.lut" : "assets.offline.unused")}</span>
						)}
					</li>
				))}
			</ul>
		</section>
	);
}
