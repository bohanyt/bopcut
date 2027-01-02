// What a project never is, whatever was sent: a line for each thing that is wrong.
const tracksOf = (scene) => [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio];
export const clipsOf = (scene) => tracksOf(scene).flatMap((t) => t.elements);
export { tracksOf };

const TIMES = ["startTime", "duration", "trimStart", "trimEnd", "sourceDuration"];

export function wrongIn(project) {
	const out = [];
	const say = (text) => out.push(text);
	const once = (seen, id, what) => {
		if (typeof id !== "string" || !id) say(`${what} has no id`);
		if (seen.has(id)) say(`the id "${id}" is there twice: ${seen.get(id)} and ${what}`);
		seen.set(id, what);
	};
	const scenes = new Set(project.scenes.map((s) => s.id));
	if (!scenes.has(project.currentSceneId)) say(`the open scene "${project.currentSceneId}" is not there`);
	const named = new Map();
	if (project.scenes.filter((s) => s.isMain).length !== 1) say("there is not one main scene");
	for (const scene of project.scenes) {
		once(named, scene.id, "a scene");
		// As the format says: the ids of clips are apart inside of one scene, and so are those of tracks.
		const seen = new Map();
		const seenTracks = new Map();
		const ids = new Set(clipsOf(scene).map((c) => c.id));
		for (const t of tracksOf(scene)) {
			once(seenTracks, t.id, `a track of ${scene.id}`);
			const row = [...t.elements].sort((a, b) => a.startTime - b.startTime);
			row.forEach((c, i) => {
				once(seen, c.id, `a clip on ${t.id}`);
				for (const field of TIMES) if (c[field] !== undefined && !(Number.isInteger(c[field]) && c[field] >= 0)) say(`${c.id}.${field} is ${c[field]}`);
				if (!(c.duration > 0)) say(`${c.id} lasts ${c.duration}`);
				if (i && row[i - 1].startTime + row[i - 1].duration > c.startTime) say(`${row[i - 1].id} and ${c.id} lie on each other on ${t.id}`);
				if (c.type === "compound" && !scenes.has(c.sceneId)) say(`${c.id} shows the scene "${c.sceneId}", which is not there`);
				for (const field of ["transitionOf", "transitionFrom", "captionOf"]) if (c[field] && !ids.has(c[field])) say(`${c.id}.${field} is "${c[field]}", which is not there`);
				for (const to of c.attachedTo?.to ?? []) if (!ids.has(to)) say(`${c.id} goes with "${to}", which is not there`);
				for (const list of [c.effects ?? [], c.masks ?? []]) for (const one of list) if (list.filter((x) => x.id === one.id).length > 1) say(`${c.id} has "${one.id}" twice`);
				for (const [path, animation] of Object.entries(c.animations ?? {})) {
					for (const channel of animation.keys || animation.follow ? [animation] : Object.values(animation)) {
						const keys = Array.isArray(channel?.keys) ? channel.keys : [];
						keys.forEach((k, n) => {
							if (!Number.isInteger(k.time)) say(`${c.id} has a key of ${path} at ${k.time}`);
							if (n && !(keys[n - 1].time < k.time)) say(`${c.id} has keys of ${path} at ${keys[n - 1].time} and then ${k.time}`);
						});
						if (new Set(keys.map((k) => k.id)).size !== keys.length) say(`${c.id} has two keys of ${path} with one id`);
						for (const to of channel?.follow?.to ?? []) if (!ids.has(to)) say(`${path} of ${c.id} follows "${to}", which is not there`);
					}
				}
			});
		}
		for (const note of scene.bookmarks ?? []) if (!Number.isInteger(note.time) || note.time < 0) say(`a note is at ${note.time}`);
	}
	nothing(project, "", say);
	return out;
}

/** Messages that are there to take clips away, or put others in their place. */
const TAKES = /^(\w+\.(press|typed|drop)|agent\.(cut|delete|compound|uncompound|multicam)|model\.(act|light|scene|shot)|moments\.(pick|quick|tighten)|place\.detach|review\.(back|back_all|pick|reject|restore)|scenes\.(compound|cover|delete|multicam|subject|uncompound)|sound\.(tighten|together)|text\.(caption|count|fillers|fix|import|merge|template))$/;
export const mayTake = (name) => TAKES.test(name);

/**
 * The clips that were there before and are nowhere now. A part of a transition goes when its clips do not touch any
 * more, and a caption when no word of it is played any more.
 */
export function takenBetween(before, after) {
	const now = new Set(after.scenes.flatMap(clipsOf).map((c) => c.id));
	return before.scenes.flatMap(clipsOf).filter((c) => !c.transitionOf && !c.captionOf && !now.has(c.id)).map((c) => c.id);
}

/** A number that ran off is written as null. */
function nothing(value, at, say) {
	if (value === null) say(`${at} is null`);
	else if (typeof value === "object") for (const [key, inside] of Object.entries(value)) nothing(inside, at ? `${at}.${key}` : key, say);
}
