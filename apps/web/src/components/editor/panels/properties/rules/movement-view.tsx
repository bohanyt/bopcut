"use client";

import { ValueCurveLine } from "@/animation/components/value-curve-line";
import type { AnimationPath } from "@/animation/types";
import type { ValueCurve } from "@/animation/value-curve";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { NumberParamDefinition } from "@/params";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { amountSuffix } from "./rule-settings";

/**
 * The whole movement of a property of this clip, with the playhead on it. `shown` and `suffix`: the numbers
 * as the property's own field has them. `part`: the piece that is being worked on (ticks of the clip).
 */
export function MovementView({ curve, element, path, shown, suffix, part }: {
	curve: ValueCurve; element: TimelineElement; path: AnimationPath; shown: NumberParamDefinition; suffix?: string; part?: { from: number; to: number };
}) {
	const { t, locale } = useI18n();
	const said = (value: number) => {
		const number = value * (shown.displayMultiplier ?? 1);
		return `${new Intl.NumberFormat(locale, { maximumFractionDigits: Math.abs(number) < 10 ? 2 : 0 }).format(number)}${amountSuffix(path, suffix) ?? ""}`;
	};
	const range = { low: said(curve.low), high: said(curve.high) };
	const repeats = curve.round !== undefined && curve.round < curve.duration;
	const share = (time: number) => `${(Math.min(Math.max(time, 0), curve.duration) / curve.duration) * 100}%`;
	return (
		<div
			role="img"
			aria-label={repeats
				? t("rules.curve", { seconds: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(curve.round! / TICKS_PER_SECOND), ...range })
				: t("rules.curveFree", range)}
			data-movement-view=""
			className="bg-background relative h-12 w-full overflow-hidden rounded-sm border"
		>
			{part && <span className="bg-primary/15 border-primary/50 absolute inset-y-0 border-x" data-movement-part="" style={{ left: share(part.from), right: `calc(100% - ${share(part.to)})` }} />}
			<ValueCurveLine curve={curve} className="text-foreground/70" />
			<PlayheadLine element={element} />
		</div>
	);
}

/** Where the playhead is in the clip: only this line moves while it plays. */
function PlayheadLine({ element }: { element: Pick<TimelineElement, "startTime" | "duration"> }) {
	const share = useEditor((editor) => {
		const along = (editor.playback.getCurrentTime() - element.startTime) / element.duration;
		return along >= 0 && along <= 1 ? Math.round(along * 1000) / 10 : null;
	});
	return share === null ? null : <span className="bg-primary absolute inset-y-0 w-px" data-movement-playhead="" style={{ left: `${share}%` }} />;
}
