import { type ReactNode, useState } from "react";
import { ContextMenuTrigger } from "@/components/ui/context-menu";

const CLIP = "[data-timeline-element-id]";

/**
 * The trigger of a track row's menu. A finger held on a clip opens that clip's menu, and the row around
 * the clip would open its own menu at the same moment, because each menu starts its own long-press timer.
 * While a finger that started on a clip is down, the row's trigger is off (turning it off also stops the
 * timer it started), so only the clip's menu opens. A long press on empty row space still opens the row's
 * menu, and a right click on a clip opens only the clip's menu, as before.
 */
export function TrackRowMenuTrigger({ children }: { children: ReactNode }) {
	const [fingerOnClip, setFingerOnClip] = useState(false);
	const release = () => setFingerOnClip(false);
	return (
		<ContextMenuTrigger
			asChild
			disabled={fingerOnClip}
			onPointerDown={(event) =>
				setFingerOnClip(
					event.pointerType !== "mouse" &&
						event.target instanceof Element &&
						event.target.closest(CLIP) !== null,
				)
			}
			onPointerUp={release}
			onPointerCancel={release}
		>
			{children}
		</ContextMenuTrigger>
	);
}
