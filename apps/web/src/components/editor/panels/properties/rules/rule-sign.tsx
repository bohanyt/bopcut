import { HugeiconsIcon } from "@hugeicons/react";
import { RepeatIcon } from "@hugeicons/core-free-icons";
import type { RuleKind } from "./rule-settings";

/** The movement as a line, from left to right in time. */
const LINES: Record<Exclude<RuleKind, "loop"> | "none" | "follow", string> = {
	none: "M3 12h18",
	sway: "M2 12c1.7-7.5 5-7.5 6.7 0s5 7.5 6.6 0 5-7.5 6.7 0",
	wiggle: "M2 13l2.6-4 2.4 7 2.6-11 2.6 13 2.4-8 2.2 4 2.4-7 2.8 6",
	// The same wave twice, the second one later.
	follow: "M2 9c1.8-5 4.2-5 6 0s4.2 5 6 0 4.2-5 6 0M4 17c1.8-5 4.2-5 6 0s4.2 5 6 0 4.2-5 6 0",
	spring: "M2 19C5.5 19 5 4 8.5 4S11 15 14 15s2.2-6 4.4-6 1.8 2.5 3.6 2.5",
};

export function RuleSign({ kind, className }: { kind: RuleKind | "none" | "follow"; className?: string }) {
	if (kind === "loop") return <HugeiconsIcon icon={RepeatIcon} className={className} aria-hidden="true" />;
	return (
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
			<path d={LINES[kind]} />
		</svg>
	);
}
