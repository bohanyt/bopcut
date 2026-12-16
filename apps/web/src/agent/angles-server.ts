// get_angles: the multicam clips of a saved project, each with its angles, its sound and which angle shows from
// when, for an agent that changes them with the `angles` op (docs/agent/compounds.md, *Multicam clips*). Few
// tokens, where the whole snapshot of an hour with hundreds of cuts is long.
import { syncSnapshot } from "@/sync/op-log-server";
import { isMulticamScene } from "@/multicam/angles";
import type { TScene } from "@/timeline";
import { getUserScenes } from "@/timeline/compound";
import { multicamFacts, rowsOf } from "./multicam-facts";
import { getSceneInstances } from "./scene-graph";

export function anglesIn(scenes: TScene[]) {
	const mixes = getUserScenes({ scenes });
	return mixes.flatMap((mix) => {
		const instances = getSceneInstances(scenes, mix.id);
		// One entry for each track with pieces of a clip, which is what the op changes.
		return scenes.filter(isMulticamScene).flatMap((scene) => rowsOf(mix, instances.get(scene.id)?.instances ?? []).flatMap((own) => {
			const facts = multicamFacts(scene, own);
			if (!facts) return [];
			const first = own.map(({ chain }) => chain.at(-1)!).sort((a, b) => a.startTime - b.startTime)[0];
			return [{
				match: first.agentId ? { agentId: first.agentId } : { id: first.id },
				name: scene.name,
				...(mixes.length > 1 && { sceneId: mix.id }),
				// The op is for the timeline itself: inside another compound clip, `set` changes a piece.
				...(own[0].chain.length > 1 && { nested: true }),
				...facts,
			}];
		}));
	});
}

export async function readAngles(projectId: string) {
	const stored = await syncSnapshot(projectId);
	return stored && { projectId, clips: anglesIn(stored.scenes) };
}
