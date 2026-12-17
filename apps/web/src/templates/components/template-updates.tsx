"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import type { Locale } from "@/i18n/locale";
import { useI18n } from "@/i18n/provider";
import type { createTranslator } from "@/i18n/translate";
import type { EditorCore } from "@/core";
import { lockedElementIds } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import type { TScene } from "@/timeline/types";
import { olderCopies } from "../newer";
import { loadOwnTemplates, useOwnTemplates } from "../own";
import { TemplateGone } from "../own-types";

/** Those of these contents that have nothing locked inside; the person is told of the others. */
function withoutLocked(editor: EditorCore, sceneIds: readonly string[]): string[] {
	const locked = new Map(editor.scenes.getScenes().filter(({ id }) => sceneIds.includes(id)).map(({ id, tracks }) => [id, lockedElementIds(tracks).size]));
	const count = [...locked.values()].reduce((sum, each) => sum + each, 0);
	if (count) toastLockedClips(count);
	return sceneIds.filter((id) => !locked.get(id));
}

/** Makes these contents again from their design as it is now (see remakeTemplates); says so when that fails. */
export async function remake({ t, sceneIds, ...options }: { editor: EditorCore; sceneIds: readonly string[]; locale: Locale; keep?: boolean; t: ReturnType<typeof createTranslator> }): Promise<void> {
	const open = withoutLocked(options.editor, sceneIds);
	if (!open.length) return;
	try {
		const { remakeTemplates } = await import("../remake");
		await remakeTemplates({ ...options, sceneIds: open });
	} catch (error) {
		console.error("Template:", error);
		toast.error(t(error instanceof TemplateGone ? "template.gone" : "template.loadFailed"));
	}
}

/**
 * That the design of this clip has a newer version, with what brings it: in this clip, or in every clip of it in the
 * project. It looks when the clip is selected, and never by itself after that.
 */
export function NewerVersion({ content, builtInVersion }: { content: TScene; builtInVersion: (id: string) => string | undefined }) {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const templates = useOwnTemplates((state) => state.templates);
	const [busy, setBusy] = useState(false);
	const { id, hash } = content.template?.from ?? {};
	const builtIn = id === undefined ? undefined : builtInVersion(id);
	const own = id !== undefined && builtIn === undefined;
	useEffect(() => {
		if (own) void loadOwnTemplates();
	}, [own, content.id]);
	const version = builtIn ?? templates?.find((head) => head.id === id)?.hash;
	if (id === undefined || version === undefined || version === hash) return null;
	const all = olderCopies(editor.scenes.getScenes(), { id, version });
	const update = async (sceneIds: readonly string[]) => {
		setBusy(true);
		await remake({ editor, sceneIds, locale, keep: true, t });
		setBusy(false);
	};
	return (
		<div role="status" data-template-newer className="bg-accent mx-4 mb-4 flex flex-col gap-2 rounded-md p-3">
			<p className="text-sm">{t("template.newer")}</p>
			<p className="text-muted-foreground text-xs">{t("template.updateHint")}</p>
			<div className="flex flex-wrap gap-2">
				<Button size="sm" disabled={busy} onClick={() => void update([content.id])}>{t("template.update")}</Button>
				{all.sceneIds.length > 1 && <Button size="sm" variant="outline" disabled={busy} onClick={() => void update(all.sceneIds)}>{t("template.updateAll", { count: all.clips })}</Button>}
			</div>
		</div>
	);
}

/** Lays these out for the frame they are in now: shown while one of them is laid out for another. */
export function FitToFrame({ contents }: { contents: readonly TScene[] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const frame = useEditor((e) => e.project.getCanvasSizeOrNull());
	if (!frame || contents.every(({ template }) => template?.frame.width === frame.width && template.frame.height === frame.height)) return null;
	const fit = async () => {
		const { fitToFrame } = await import("../fit-frame");
		editor.timeline.changeTemplates({ sceneIds: withoutLocked(editor, contents.map(({ id }) => id)), change: (scene) => fitToFrame(scene, frame) });
	};
	return <Button size="sm" variant="secondary" className="w-full" title={t("template.fitFrameHint")} data-template-fit-frame onClick={() => void fit()}>{t("template.fitFrame")}</Button>;
}
