"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { TICKS_PER_SECOND } from "@/wasm";
import { putNewVoice, useNewVoice } from "../new-voice";
import type { OldVoice } from "../old-voice";

const clock = (ticks: number) => {
	const seconds = Math.round(ticks / TICKS_PER_SECOND);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Asks which voice the chosen clips replace, when several say the same. Mounted once in the editor. */
export function WhichVoiceHost() {
	const asking = useNewVoice((state) => state.asking);
	return asking && <WhichVoiceDialog key={asking.clips.join()} {...asking} />;
}

function WhichVoiceDialog({ clips, voices, guesses }: NonNullable<ReturnType<typeof useNewVoice.getState>["asking"]>) {
	const { t } = useI18n();
	const editor = useEditor();
	const [chosen, setChosen] = useState("0");
	const close = () => useNewVoice.setState({ asking: null });
	const show = ({ clips: own }: OldVoice) => {
		const ids = new Set(own.map(({ id }) => id)), { tracks } = editor.scenes.getActiveScene();
		editor.selection.setSelectedElements({ elements: [...tracks.overlay, ...tracks.audio].flatMap((track) => track.elements.flatMap(({ id }) => (ids.has(id) ? [{ trackId: track.id, elementId: id }] : []))) });
		editor.playback.seek({ time: own[0].startTime });
		editor.playback.revealPlayhead();
	};
	return (
		<Dialog open onOpenChange={(open) => { if (!open) close(); }}>
			{/* Clear and high on the screen: Show points at the voice in the timeline below. */}
			<DialogContent className="top-[34%] sm:max-w-md" overlayClassName="bg-transparent backdrop-blur-none">
				<DialogHeader>
					<DialogTitle>{t("newVoice.which")}</DialogTitle>
					<DialogDescription>{t("newVoice.whichHint")}</DialogDescription>
				</DialogHeader>
				<form
					className="contents"
					onSubmit={(event) => {
						event.preventDefault();
						close();
						putNewVoice({ editor, ids: new Set(clips), old: voices[Number(chosen)], guesses, t });
					}}
				>
					<DialogBody className="gap-3">
						<RadioGroup value={chosen} onValueChange={setChosen} aria-label={t("newVoice.which")} className="max-h-60 gap-0 overflow-y-auto">
							{voices.map((voice, index) => (
								<div key={voice.clips[0].id} className="flex items-center gap-2 px-1 py-0.5 pointer-coarse:min-h-11">
									<RadioGroupItem id={`old-voice-${index}`} value={String(index)} />
									<Label htmlFor={`old-voice-${index}`} className="min-w-0 flex-1 truncate text-sm font-normal">
										{`${voice.clips[0].name} · ${voice.track} · ${clock(voice.clips[0].startTime)}`}
									</Label>
									<Button type="button" variant="ghost" size="sm" onClick={() => show(voice)}>{t("shots.show")}</Button>
								</div>
							))}
						</RadioGroup>
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={close}>{t("common.cancel")}</Button>
						<Button type="submit">{t("newVoice.replace")}</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
