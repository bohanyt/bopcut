"use client";

// The face of stickers of a 3D character: a list for each eye and the mouth, and a button for each extra. A pick goes on
// the clip as keyframes from the playhead on (agent/face-pick).
import { useEffect, useMemo, useState } from "react";
import type { Stickers } from "@/agent/face-pick";
import type { FeelingName } from "@/agent/acting/faces";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { wholeMediaFile } from "@/media/media-file";
import type { MediaAsset } from "@/media/types";
import type { ImageElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { useElementPlayhead } from "../hooks/use-element-playhead";

/** Loaded for a character that has such a face. */
const load = () => Promise.all([import("@/agent/face-pick"), import("@/model3d/own-character"), import("@/agent/acting/faces")]).then(([pick, { readOwnCharacter }, { FEELING_NAMES }]) => ({ ...pick, readOwnCharacter, FEELING_NAMES }));
type Tools = Awaited<ReturnType<typeof load>>;
const LOOKS = ["open", "wide", "angry", "sad", "sleepy", "closed", "happy", "squeezed", "smile", "flat", "worried", "smug", "talk", "o", "grin", "laugh", "shout", "blush", "tears", "sweat"] as const;

export function ModelFaceFields({ element, trackId, mediaAsset }: { element: ImageElement; trackId: string; mediaAsset: MediaAsset }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [face, setFace] = useState<{ tools: Tools; own: Stickers } | null>(null);
	useEffect(() => {
		let live = true;
		// A file that is no character has none.
		Promise.all([load(), wholeMediaFile(mediaAsset.file).then((file) => file.arrayBuffer())]).then(([tools, bytes]) => {
			const own = tools.stickersOfCharacter(tools.readOwnCharacter(new Uint8Array(bytes)));
			if (live && own) setFace({ tools, own });
		}).catch(() => {});
		return () => { live = false; };
	}, [mediaAsset.file]);
	const { localTime, getLocalTime } = useElementPlayhead({ startTime: element.startTime, duration: element.duration, hasKeyframes: true });
	// Read once per change of the clip, not with every step of the playhead.
	const worn = useMemo(() => face && Object.fromEntries((["eyeR", "eyeL", "mouth", ...face.own.extras.map((extra) => `extra:${extra}` as const)] as const).map((place) => [place, face.tools.wearing(element, place, face.own)])), [face, element]);
	if (!face || !worn) return null;
	const { tools: { looksOf, pickSticker, pickFeeling, FEELING_NAMES }, own } = face;
	const nameOf = (look: string) => { const known = LOOKS.find((each) => each === look.toLowerCase()); return known ? t(`properties.look.${known}`) : look; };
	const change = (made: (clip: ImageElement, from: number) => ImageElement) => {
		const { animations } = made(element, Math.max(0, getLocalTime()) / TICKS_PER_SECOND);
		if (animations !== element.animations) editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: { animations } }] });
	};
	const places = [["eyeR", "properties.faceEyeR"], ["eyeL", "properties.faceEyeL"], ["mouth", "properties.faceMouth"]] as const;
	return (
		<div className="flex flex-col gap-1.5" data-model-face>
			<Label>{t("properties.face")}</Label>
			<div className="flex flex-wrap gap-1.5" role="group" aria-label={t("properties.faceFeeling")}>
				{FEELING_NAMES.map((feeling: FeelingName) => (
					<Button key={feeling} variant="outline" size="sm" data-feeling={feeling} onClick={() => change((clip, from) => pickFeeling(clip, feeling, own, from))}>{t(`properties.feeling.${feeling}`)}</Button>
				))}
			</div>
			{places.map(([place, label]) => {
				const looks = looksOf(place, own), now = worn[place](localTime / TICKS_PER_SECOND);
				return looks.length > 1 && (
					<div key={place} className="flex items-center gap-2">
						<Label className="text-muted-foreground w-24 shrink-0 text-xs">{t(label)}</Label>
						<Select value={now} onValueChange={(look) => change((clip, from) => pickSticker(clip, place, look, own, from))}>
							<SelectTrigger className="w-full" aria-label={t(label)} data-face={place}><SelectValue>{nameOf(now)}</SelectValue></SelectTrigger>
							<SelectContent>{looks.map((look) => <SelectItem key={look} value={look}>{nameOf(look)}</SelectItem>)}</SelectContent>
						</Select>
					</div>
				);
			})}
			{own.extras.length > 0 && (
				<div className="flex flex-wrap gap-1.5" role="group" aria-label={t("properties.faceExtras")}>
					{own.extras.map((extra) => {
						const place = `extra:${extra}` as const, [none, on] = looksOf(place, own), wears = worn[place](localTime / TICKS_PER_SECOND) === on;
						return <Button key={extra} variant={wears ? "secondary" : "outline"} size="sm" aria-pressed={wears} data-extra={extra} onClick={() => change((clip, from) => pickSticker(clip, place, wears ? none : on, own, from))}>{nameOf(extra)}</Button>;
					})}
				</div>
			)}
			<p className="text-muted-foreground text-xs">{t("properties.faceHint")}</p>
		</div>
	);
}
