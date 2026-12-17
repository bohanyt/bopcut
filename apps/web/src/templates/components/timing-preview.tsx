"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useI18n } from "@/i18n/provider";
import type { Frame } from "../definition";
import type { TemplateFile } from "../file";
import { STRIP_BACKGROUND } from "../strip-look";
import { shortestWhole } from "../stretch";
import { StripPicture } from "./strip-picture";

type Drawn = { start: number; end: number; frame: Frame; pictures: { duration: number; src: string }[] };

/** How short and how long to show it, in seconds: as short as its start and end allow, and twice as long as it is. */
export function previewLengths({ duration, in: start, out: end }: Pick<TemplateFile, "duration" | "in" | "out">): [short: number, long: number] {
	const short = start + end > 0 ? Math.max(1, shortestWhole({ in: start, out: end })) : duration / 2;
	return [Math.min(short, duration), duration * 2];
}

/** Plays it short and long, to see whether the start and the end are measured right. Drawn when asked for. */
export function TimingPreview({ make, start, end, disabled }: { make: () => Promise<TemplateFile>; start: number; end: number; disabled: boolean }) {
	const { t } = useI18n();
	const [drawn, setDrawn] = useState<Drawn | null>(null);
	const [state, setState] = useState<"rest" | "drawing" | "failed">("rest");
	const open = useRef(true);
	useEffect(() => {
		open.current = true;
		return () => { open.current = false; };
	}, []);
	const shown = drawn?.start === start && drawn.end === end ? drawn : null;
	const draw = async () => {
		setState("drawing");
		try {
			const file = await make();
			const { drawStrip } = await import("../strip");
			const pictures: Drawn["pictures"] = [];
			for (const duration of previewLengths(file)) {
				const src = await drawStrip(file, { duration, shouldStop: () => !open.current });
				if (!open.current) return;
				if (!src) throw new Error("no pictures");
				pictures.push({ duration, src });
			}
			setDrawn({ start, end, frame: file.frame, pictures });
			setState("rest");
		} catch (error) {
			console.warn("Could not draw the template's preview:", error);
			if (open.current) setState("failed");
		}
	};
	return (
		<div className="flex flex-col items-start gap-2">
			{shown ? (
				<div className="grid w-full grid-cols-2 gap-3" data-timing-preview>
					{shown.pictures.map(({ duration, src }, index) => (
						<figure key={duration} className="flex min-w-0 flex-col gap-1">
							<div className="aspect-video w-full overflow-hidden rounded-sm" style={{ backgroundColor: STRIP_BACKGROUND }}>
								<StripPicture src={src} frame={shown.frame} timing={{ duration, in: start, out: end }} playing="over" />
							</div>
							<figcaption className="text-muted-foreground text-xs">{t(index === 0 ? "template.short" : "template.long", { seconds: Math.round(duration * 10) / 10 })}</figcaption>
						</figure>
					))}
				</div>
			) : (
				<Button type="button" variant="outline" size="sm" disabled={disabled || state === "drawing"} onClick={() => void draw()}>
					{state === "drawing" && <Spinner className="size-4" />}{t("template.tryLengths")}
				</Button>
			)}
			{state === "failed" && !shown && <p role="status" className="text-muted-foreground text-xs">{t("template.previewFailed")}</p>}
		</div>
	);
}
