"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Section, SectionContent, SectionHeader, SectionTitle } from "@/components/section";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { formatTime } from "@/retrieval/time";
import { converts, lengthOf, splitChoices, type SplitChoice, type SplitQuestion, type SplitRecording } from "./split-question";

/** A length to the second; a gap shorter than ten seconds to the tenth. */
const clock = (seconds: number) => formatTime(Math.round(seconds));
const gapLength = (seconds: number) => formatTime(seconds < 10 ? seconds : Math.round(seconds));

const LABELS: Record<SplitChoice, StaticMessageKey> = { "real-time": "split.realTime", "back-to-back": "split.backToBack", separate: "split.separate" };

/** Asks whether the files of an import that look like one recording are joined (#1624). Nothing is imported before it is answered. */
export function SplitRecordingDialog({ question, onAnswer }: { question: SplitQuestion; onAnswer: (choice: SplitChoice | null) => void }) {
	const { t } = useI18n();
	const ids = useId();
	const choices = splitChoices(question);
	const [chosen, setChosen] = useState<SplitChoice>(choices[0]);
	const { recordings, others } = question;
	const files = recordings.flatMap((recording) => recording.files);
	const gaps = recordings.reduce((count, recording) => count + recording.gaps, 0);
	const footage = clock(lengthOf(question, "back-to-back"));
	const longest = gapLength(Math.max(...recordings.map(({ longestGap }) => longestGap)));

	const label = (choice: SplitChoice) => t(choice === "back-to-back" && !gaps ? "split.join" : LABELS[choice]);
	const hint = (choice: SplitChoice) => {
		if (choice === "separate") return t("split.separateHint");
		const about = choice === "real-time" ? t("split.realTimeHint") : gaps ? t("split.backToBackHint") : "";
		return [about, t(converts(question, choice) ? "split.converts" : "split.asTheyAre")].filter(Boolean).join(" ");
	};

	return (
		<Dialog open onOpenChange={(open) => { if (!open) onAnswer(null); }}>
			<DialogContent
				className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-lg"
				data-split-recording=""
				data-keeps-phone-sheet=""
				// A press beside it is no answer: the files would be gone without a word.
				onPointerDownOutside={(event) => event.preventDefault()}
				onInteractOutside={(event) => event.preventDefault()}
			>
				<DialogHeader>
					<DialogTitle className="pr-8 leading-snug">
						{recordings.length === 1 ? t("split.title", { count: files.length }) : t("split.titleMany", { count: files.length, recordings: recordings.length })}
					</DialogTitle>
					<DialogDescription role="status">
						{gaps ? t("split.summaryGaps", { count: files.length, footage, gaps, longest }) : t("split.summary", { count: files.length, footage })}
					</DialogDescription>
				</DialogHeader>
				<form
					className="contents"
					onSubmit={(event) => { event.preventDefault(); onAnswer(chosen); }}
					// Enter takes the chosen one: a radio button does not send its form by itself.
					onKeyDown={(event) => {
						if (event.key === "Enter" && event.target instanceof Element && event.target.getAttribute("role") === "radio") onAnswer(chosen);
					}}
				>
					<DialogBody className="overflow-y-auto">
						<RadioGroup value={chosen} onValueChange={(value) => setChosen(choices.find((choice) => choice === value) ?? chosen)} aria-label={t("split.question")} className="gap-3">
							{choices.map((choice) => (
								<div key={choice} className="flex items-start gap-3">
									<RadioGroupItem id={`${ids}-${choice}`} value={choice} aria-describedby={`${ids}-${choice}-hint`} autoFocus={choice === choices[0]} className="mt-0.5 shrink-0" />
									<div className="flex min-w-0 flex-1 flex-col gap-1">
										<Label htmlFor={`${ids}-${choice}`} className="flex flex-wrap items-baseline gap-x-2">
											{label(choice)}
											{choice !== "separate" && <span className="text-muted-foreground font-normal tabular-nums">{clock(lengthOf(question, choice))}</span>}
										</Label>
										<p id={`${ids}-${choice}-hint`} className="text-muted-foreground text-xs">{hint(choice)}</p>
									</div>
								</div>
							))}
						</RadioGroup>
						{recordings.some(({ uncertain }) => uncertain) && <p className="text-muted-foreground text-xs">{t("split.uncertain")}</p>}
						{recordings.some(({ outOfOrder }) => outOfOrder) && <p className="text-muted-foreground text-xs">{t("split.outOfOrder")}</p>}
						{others > 0 && <p className="text-muted-foreground text-xs">{t("split.others", { count: others })}</p>}
						<Section collapsible defaultOpen={false} showBottomBorder={false} className="-mx-4">
							<SectionHeader><SectionTitle>{t("split.files")}</SectionTitle></SectionHeader>
							<SectionContent>
								{recordings.map((recording, index) => (
									<Files key={index} recording={recording} title={recordings.length > 1 ? t("split.recording", { number: index + 1, length: clock(recording.footage) }) : null} />
								))}
							</SectionContent>
						</Section>
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={() => onAnswer(null)}>{t("common.cancel")}</Button>
						<Button type="submit">{t(chosen === "separate" ? "split.import" : "split.joinNow")}</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function Files({ recording: { files }, title }: { recording: SplitRecording; title: string | null }) {
	const { t } = useI18n();
	return (
		<>
			{title && <p className="pt-2 pb-1 text-xs font-medium">{title}</p>}
			<ol className="flex max-h-48 flex-col overflow-y-auto text-xs" tabIndex={0} aria-label={title ?? t("split.files")}>
				{files.map(({ name, duration, gapBefore }, index) => (
					<li key={index} className="flex items-baseline gap-2 py-0.5">
						<span className="text-muted-foreground w-7 shrink-0 text-right tabular-nums">{index + 1}</span>
						<span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
						{gapBefore > 0 && <span className="text-muted-foreground shrink-0 tabular-nums">{t("split.gapBefore", { length: gapLength(gapBefore) })}</span>}
						<span className="shrink-0 tabular-nums">{clock(duration)}</span>
					</li>
				))}
			</ol>
		</>
	);
}
