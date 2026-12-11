import { useState } from "react";
import { expandedIdsByTrack } from "@/timeline/components/expanded-layout";

type Lanes = {
	tracks: readonly { id: string; elements: readonly { id: string }[] }[];
	expandedElementIds: ReadonlySet<string>;
	byTrack: Map<string, ReadonlySet<string>>;
};

/**
 * Each track's clips with open keyframe lanes, keeping a track's Set while its open lanes stay the same
 * (see expandedIdsByTrack). Worked out again during the render whose inputs changed, from the result
 * the last committed render kept: a render React throws away keeps nothing.
 */
export function useExpandedIdsByTrack({ tracks, expandedElementIds }: Omit<Lanes, "byTrack">): Map<string, ReadonlySet<string>> {
	const [lanes, setLanes] = useState<Lanes>(() => ({
		tracks, expandedElementIds, byTrack: expandedIdsByTrack({ tracks, expandedElementIds, previous: new Map() }),
	}));
	if (lanes.tracks === tracks && lanes.expandedElementIds === expandedElementIds) return lanes.byTrack;
	const byTrack = expandedIdsByTrack({ tracks, expandedElementIds, previous: lanes.byTrack });
	setLanes({ tracks, expandedElementIds, byTrack });
	return byTrack;
}
