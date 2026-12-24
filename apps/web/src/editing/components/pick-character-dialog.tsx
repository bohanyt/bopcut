"use client";

import { useCallback, useState } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { SourceRect } from "@/reframe/split-layout";
import type { ElementRef } from "@/timeline/types";
import { cutOutClipCharacter, usableBox } from "../cut-out-character";
import { PictureBox, PictureCanvas, readClipPicture, useClipPicture } from "./picture-box";

/** The clip a character is being picked in, or null. */
export const usePickCharacterRequest = create<{ clip: ElementRef | null }>(() => ({ clip: null }));

/** Asks which character to cut out of a clip, then runs it. Mounted once in the editor. */
export function PickCharacterHost({ read = readClipPicture }: { read?: typeof readClipPicture }) {
	const clip = usePickCharacterRequest((state) => state.clip);
	const editor = useEditor();
	const { t } = useI18n();
	const close = () => usePickCharacterRequest.setState({ clip: null });
	const shown = useClipPicture({ editor, clip, read, failed: () => {
		close();
		toast.error(t("removeArea.noPicture"));
	} });
	if (!clip || !shown) return null;
	return (
		<PickCharacterDialog
			key={`${clip.trackId}:${clip.elementId}`}
			picture={shown.picture}
			onCancel={close}
			onConfirm={(area) => {
				close();
				void cutOutClipCharacter({ editor, clip, picked: { area, at: shown.at } });
			}}
		/>
	);
}

/** The person drags a box around one character; it is followed from this picture on. */
export function PickCharacterDialog({ picture, onCancel, onConfirm }: { picture: ImageBitmap; onCancel: () => void; onConfirm: (box: SourceRect) => void }) {
	const { t } = useI18n();
	const [box, setBox] = useState<SourceRect | null>(null);
	const { width, height } = picture, usable = box && usableBox(box) ? box : null;
	const draw = useCallback((canvas: HTMLCanvasElement) => { canvas.getContext("2d")?.drawImage(picture, 0, 0); }, [picture]);
	return (
		<Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>{t("character.pickTitle")}</DialogTitle>
					<DialogDescription>{t("character.pickDraw")}</DialogDescription>
				</DialogHeader>
				<DialogBody className="min-h-0 gap-4 overflow-y-auto">
					<PictureBox label={t("removeArea.area")} width={width} height={height} box={box} onBox={setBox} usable={!!usable}>
						<PictureCanvas width={width} height={height} draw={draw} />
					</PictureBox>
					<p className="text-muted-foreground text-xs">{t("character.pickNote")}</p>
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onCancel}>{t("common.cancel")}</Button>
					<Button disabled={!usable} onClick={() => usable && onConfirm(usable)}>{t("character.pickApply")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
