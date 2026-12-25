"use client";

// Ready-made motions of a 3D character, a button each: one puts its keyframes on the clip from the playhead on
// (see agent/motions). Shown when the model has the parts they move.
import { toast } from "sonner";
import { type AgentMotion, DEFAULT_PARTS, LIMBS, MOTIONS, type MotionName } from "@/agent/motions";
import { getElementLocalTime } from "@/animation";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ImageElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

/** What a motion needs; `character`, the whole figure, is only bobbed and may be missing. */
const NEEDED = LIMBS.filter((limb) => limb !== "character").map((limb) => DEFAULT_PARTS[limb]);

export function canAct(names: readonly string[]): boolean {
	return NEEDED.every((name) => names.includes(name));
}

export function ModelMotionButtons({ element, trackId }: { element: ImageElement; trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const add = async (motion: MotionName) => {
		// Breathing is for the whole clip: it goes around what is there.
		const start = motion === "idle" ? 0 : getElementLocalTime({ timelineTime: editor.playback.getCurrentTime(), elementStartTime: element.startTime, elementDuration: element.duration }) / TICKS_PER_SECOND;
		const given: AgentMotion = { motion, start };
		try {
			const { moveClip } = await import("@/agent/motion-clip");
			// As the clip is now: another motion may have been put on it while this was loading.
			const now = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId: element.id }] })[0]?.element;
			if (now?.type !== "image") return;
			const { animations } = moveClip(now, { motions: [given], label: element.name }, "", { scenes: [], rootSceneId: "", wordsFor: () => undefined });
			editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: { animations } }] });
		} catch {
			toast.error(t("properties.motionNoRoom"));
		}
	};
	return (
		<div className="flex flex-col gap-1.5" data-model-motions>
			<Label>{t("properties.motions")}</Label>
			<div className="flex flex-wrap gap-1.5">
				{MOTIONS.map((motion) => (
					<Button key={motion} variant="outline" size="sm" data-motion={motion} onClick={() => add(motion)}>{t(`properties.motion.${motion}`)}</Button>
				))}
			</div>
			<p className="text-muted-foreground text-xs">{t("properties.motionsHint")}</p>
		</div>
	);
}
