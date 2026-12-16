"use client";

import { useI18n } from "@/i18n/provider";
import { MULTICAM_ANGLE_COLORS } from "@/timeline/components/theme";
import type { CompoundElement, TScene } from "@/timeline/types";
import { angleOf, partsWithoutPicture } from "../angles";

export const angleColor = (number: number): string => MULTICAM_ANGLE_COLORS[(number - 1) % MULTICAM_ANGLE_COLORS.length];

const EMPTY_STRIPES = "repeating-linear-gradient(135deg, rgba(0,0,0,0.75) 0 6px, rgba(60,60,60,0.75) 6px 12px)";

/** What tells a piece's angle on the timeline: its color, its number and its name, and where it was not recorded. A narrow piece keeps the number, a sliver the color. */
export function PieceMarks({ scene, piece }: { scene: TScene; piece: CompoundElement }) {
	const { t } = useI18n();
	const shown = angleOf(scene, piece);
	if (!shown) return null;
	const { number, track: { name } } = shown;
	const percent = (ticks: number) => `${(ticks / piece.duration) * 100}%`;
	return (
		<div className="@container pointer-events-none absolute inset-0" data-piece-angle={number}>
			{partsWithoutPicture(scene, piece).map(({ from, to }) => (
				<span
					key={from}
					role="img"
					aria-label={t("multicam.notRecorded", { name })}
					data-piece-empty=""
					className="absolute inset-y-0"
					style={{ left: percent(from), width: percent(to - from), backgroundImage: EMPTY_STRIPES }}
				/>
			))}
			<span className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: angleColor(number) }} />
			<span
				className="absolute top-1.5 left-1 flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded-sm px-1 py-px text-[0.625rem] leading-tight font-medium text-black @max-[0.9rem]:hidden"
				style={{ backgroundColor: angleColor(number) }}
			>
				<span aria-hidden="true" className="font-bold tabular-nums">{number}</span>
				<span aria-hidden="true" className="truncate @max-[3.75rem]:hidden">{name}</span>
				<span className="sr-only">{t("multicam.angle", { number, name })}</span>
			</span>
		</div>
	);
}
