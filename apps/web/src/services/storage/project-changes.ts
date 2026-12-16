// A save's changes since a stored copy, as the body of a PATCH (see DiskAdapter): loaded with the editor's
// first save, so pages that only list projects never load the timeline code behind it.
import { diffScenes, encodeSyncJson, isSyncedOp } from "@/sync/ops";
import { scenesFromStored } from "@/sync/stored-scenes";
import type { SerializedProject } from "./types";

/** The timeline's changes from the copy `baseText` (its JSON) to `value` as ops, the other fields whole. */
export function projectChanges(baseText: string, value: SerializedProject): string {
	const before = scenesFromStored((JSON.parse(baseText) as SerializedProject).scenes);
	const ops = diffScenes(before, scenesFromStored(value.scenes)).filter(isSyncedOp);
	const { scenes: _scenes, navigation: _navigation, ...project } = value;
	return encodeSyncJson({ ops, project });
}
