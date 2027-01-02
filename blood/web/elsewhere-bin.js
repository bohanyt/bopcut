// In the bin: the files of the open project that it plays from another disk, and the press that copies them into it
// (elsewhere.js).
import { send } from "./bridge.js";
import { askElsewhere, pressOf, textOf, watching } from "./elsewhere.js";
import { media } from "./media.js";
import { onFiles } from "./projects.js";

const KEY = "copy here";
/** Of which project the bin is. */
let here = null;
const all = watching(
	() => media.changes++,
	(id, why) => why && id === here && send({ kind: "note", text: why }),
);

onFiles(async (files, project) => {
	here = project?.id ?? null;
	if (!here || !files.length) return;
	const answer = await askElsewhere(`?project=${encodeURIComponent(here)}`);
	if (answer.ok) all.learn(project.id, answer);
});

/** The parts of the bin that say it. */
export function elsewhereParts() {
	const now = here && all.known.get(here);
	return now ? [{ kind: "text", key: "elsewhere", label: textOf(now) }, { kind: "button", key: KEY, label: pressOf(now) }] : [];
}

/** Whether a press in the bin was for that button. */
export function pressedElsewhere(key) {
	if (key !== KEY || !here) return false;
	all.press(here);
	return true;
}
