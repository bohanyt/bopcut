"use client";

import { lazy, Suspense } from "react";
import { useSplitQuestion } from "./split-question";

const Dialog = lazy(() => import("./split-recording-dialog").then(({ SplitRecordingDialog }) => ({ default: SplitRecordingDialog })));

/** Mounted once in the editor: asks about the files of a split recording (see split-import). */
export function SplitRecordingHost() {
	const asking = useSplitQuestion((state) => state.asking);
	if (!asking) return null;
	return (
		<Suspense fallback={null}>
			<Dialog question={asking.question} onAnswer={asking.answer} />
		</Suspense>
	);
}
