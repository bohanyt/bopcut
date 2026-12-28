"use client";

import { useMemo, type CSSProperties } from "react";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { nameOrder } from "@/utils/string";
import { importForSetting } from "../import-for-setting";
import { isDrawnFile } from "../media-utils";
import type { MediaAsset } from "../types";
import { AssetField, type AssetKind } from "./asset-field";

/** A still picture: not a 3D model or a Lottie, which are kept as images too. */
export const isStillPicture = ({ type, file }: Pick<MediaAsset, "type" | "file">): boolean => type === "image" && !isDrawnFile(file);

/** The files it takes, by type or name: a GIF that moves becomes a video, and a template file cannot hold a drawing (SVG). An `.hdr` photo is kept as a PNG. */
const STILL = /\b(png|jpe?g|webp|avif|hdr)$/i;

/** Behind a picture that may be clear in places: a black logo and a white one both show. */
const CHECKERS: CSSProperties = { background: "repeating-conic-gradient(#8a8a8a 0% 25%, #a8a8a8 0% 50%) 50% / 12px 12px" };
/** A larger file is shown by its thumbnail, which is never clear. */
const SHOWN_WHOLE = 1024 * 1024;

/** A picture small: whole, and with what is clear in it left clear. */
export function pictureOf({ file, url, thumbnailUrl }: MediaAsset): ReturnType<AssetKind["pictureOf"]> {
	const own = url && file.size <= SHOWN_WHOLE ? url : undefined;
	const src = own ?? thumbnailUrl ?? url;
	return src ? { src, whole: true, style: CHECKERS } : null;
}

/** A picture of the project that a setting shows: chosen from Media, imported (and then used at once), or taken off. */
export function PictureField({ label, value, placeholder, onPreview, onCommit }: {
	label: string;
	/** Its media id, or "" for none. */
	value: string;
	placeholder?: string;
	onPreview: (value: string) => void;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets());
	const failure = useEditor((e) => (value ? e.media.getMissingMedia().find(({ id }) => id === value) : undefined));
	const loading = useEditor((e) => {
		const projectId = e.project.getActiveOrNull()?.metadata.id;
		return projectId !== undefined && !e.media.isProjectMediaLoaded({ projectId });
	});
	const pictures = useMemo(() => assets.filter(isStillPicture).sort((a, b) => nameOrder.compare(a.name, b.name)), [assets]);
	const kind: AssetKind = {
		accept: "image/png,image/jpeg,image/webp,image/avif,.hdr",
		nameOf: ({ name }) => name,
		pictureOf,
		texts: {
			choose: t("properties.pictureChoose"), off: t("properties.pictureOff"), search: t("properties.pictureSearch"), none: t("properties.pictureNoMatch"),
			import: t("properties.pictureImport"), importing: t("properties.importing"), added: (name) => t("media.pictureAddedNamed", { name }),
		},
		importFiles: (files) => importForSetting({
			editor, files, namesProject: false,
			refused: (file) => (STILL.test(file.type || file.name) ? null : t("properties.pictureNot", { name: file.name })),
		}),
	};
	const retry = () => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		if (failure && projectId) void editor.media.retryMissingMedia({ projectId, failures: [failure] });
	};
	const missing = value !== "" && !loading && !pictures.some(({ id }) => id === value);
	return (
		<AssetField
			label={label}
			value={value}
			assets={pictures}
			kind={kind}
			problem={missing ? { text: t("properties.pictureMissing"), ...(failure && { retry }) } : null}
			loading={loading}
			placeholder={placeholder}
			onPreview={onPreview}
			onCommit={onCommit}
		/>
	);
}
