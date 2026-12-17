// Which clips in the project were made from an older version of a design (pure).
import type { SceneTracks, TScene } from "@/timeline";
import { isLockedElement, lockedElementIds } from "@/timeline/lock";

/** Their contents and how many clips show them. One that a locked clip shows, or that has a locked clip inside, is left out. */
export function olderCopies(scenes: readonly TScene[], { id, version }: { id: string; version: string }): { sceneIds: string[]; clips: number } {
	const older = new Map(scenes.flatMap(({ id: sceneId, template, tracks }) => (template?.from?.id === id && template.from.hash !== version && !lockedElementIds(tracks).size ? [[sceneId, 0]] : [])));
	const tracksOf = ({ overlay, main, audio }: SceneTracks) => [...overlay, main, ...audio];
	const locked = new Set<string>();
	for (const track of scenes.flatMap(({ tracks }) => tracksOf(tracks))) for (const element of track.elements) {
		if (element.type !== "compound" || !older.has(element.sceneId)) continue;
		if (isLockedElement(track, element)) locked.add(element.sceneId);
		older.set(element.sceneId, older.get(element.sceneId)! + 1);
	}
	const open = [...older].filter(([sceneId, clips]) => clips > 0 && !locked.has(sceneId));
	return { sceneIds: open.map(([sceneId]) => sceneId), clips: open.reduce((sum, [, clips]) => sum + clips, 0) };
}
