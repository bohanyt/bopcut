"use client";

import { useEffect, useMemo, useState } from "react";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import { useEditor } from "@/editor/use-editor";
import { lutFileOf } from "@/effects/lut/lut-file";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { AssetField, type AssetKind, type AssetRemoval } from "@/media/components/asset-field";
import { importForSetting } from "@/media/import-for-setting";
import { isLutFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import { nameOrder } from "@/utils/string";

/** A LUT's name as people call it: the ending says nothing here, where every file has it. */
const nameOf = ({ name }: { name: string }) => name.replace(/\.cube$/i, "") || name;

export function useLutKind(): AssetKind {
	const { t } = useI18n();
	const editor = useEditor();
	return {
		accept: ".cube",
		multiple: true,
		nameOf,
		pictureOf: ({ thumbnailUrl }) => (thumbnailUrl ? { src: thumbnailUrl } : null),
		texts: {
			empty: t("properties.lutEmpty"), choose: t("properties.lutChoose"), off: t("properties.lutOff"), search: t("properties.lutSearch"), none: t("properties.lutNoMatch"),
			import: t("properties.lutImport"), importing: t("properties.importing"), added: (name) => t("media.lutAddedNamed", { name }),
		},
		importFiles: (files) => importForSetting({ editor, files, refused: (file) => (isLutFile(file) ? null : t("properties.lutNotCube", { name: file.name })) }),
	};
}

/** LUTs are not in Media, so one nothing uses is removed from the project here. */
export function useLutRemoval(): AssetRemoval {
	const { t } = useI18n();
	const editor = useEditor();
	const scenes = useEditor((e) => e.scenes.getScenes());
	const inUse = useMemo(() => mediaIdsInScenes(scenes), [scenes]);
	return {
		inUse,
		label: (name) => t("properties.lutRemove", { name }),
		remove: (id) => {
			const projectId = editor.project.getActiveOrNull()?.metadata.id;
			if (projectId) editor.media.removeMediaAsset({ projectId, id });
		},
	};
}

/** The LUT an effect uses: chosen among the project's, imported from a file (and then used at once), or taken off. */
export function LutField({ label, value, onPreview, onCommit }: {
	label: string;
	/** The LUT's media id, or "" for none. */
	value: string;
	onPreview: (value: string) => void;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const kind = useLutKind();
	const removal = useLutRemoval();
	const assets = useEditor((e) => e.media.getAssets());
	const failure = useEditor((e) => (value ? e.media.getMissingMedia().find(({ id }) => id === value) : undefined));
	const loading = useEditor((e) => {
		const projectId = e.project.getActiveOrNull()?.metadata.id;
		return projectId !== undefined && !e.media.isProjectMediaLoaded({ projectId });
	});
	const luts = useMemo(() => assets.filter(({ type }) => type === "lut").sort((a, b) => nameOrder.compare(a.name, b.name)), [assets]);
	const chosen = luts.find(({ id }) => id === value);
	const { unreadable, readAgain } = useUnreadable(chosen);
	const retry = () => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		if (failure && projectId) void editor.media.retryMissingMedia({ projectId, failures: [failure] });
	};

	const missing = value !== "" && !chosen && !loading;
	const problem = missing ? {
		// A file never found in storage is listed under the name of the clip that uses it.
		text: failure && isLutFile(failure) ? t("properties.lutMissingNamed", { name: nameOf(failure) }) : t("properties.lutMissing"),
		...(failure && { retry }),
	} : chosen && unreadable !== null ? {
		text: t("properties.fileUnreadable", { name: nameOf(chosen) }),
		...(unreadable && { detail: localizeErrorDetail(unreadable, t) }),
		retry: readAgain,
	} : null;

	return <AssetField label={label} value={value} assets={luts} kind={kind} problem={problem} loading={loading} removal={removal} onPreview={onPreview} onCommit={onCommit} />;
}

/** Why the LUT's file cannot be read, or null. The preview reads the same file through the same reader, so this reads nothing twice. */
function useUnreadable(lut: MediaAsset | undefined): { unreadable: string | null; readAgain: () => void } {
	const [result, setResult] = useState<{ file: MediaAsset["file"]; reason: string } | null>(null);
	const [attempt, setAttempt] = useState(0);
	const id = lut?.id;
	const file = lut?.file;
	useEffect(() => {
		if (!id || !file) return;
		let current = true;
		lutFileOf({ id, file }).read().then(
			() => { if (current) setResult(null); },
			(error) => { if (current) setResult({ file, reason: error instanceof Error ? error.message : String(error) }); },
		);
		return () => { current = false; };
	}, [id, file, attempt]);
	return { unreadable: file && result?.file === file ? result.reason : null, readAgain: () => setAttempt((count) => count + 1) };
}
