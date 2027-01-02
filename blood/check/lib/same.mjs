// A person and an agent have one project: what the server keeps, what the page holds and what an agent is told by
// "read" are the same.

const SECOND = 120_000;

/** The server writes the length of a project in when it stores it. */
const lengthless = (text) => text.replace(/("metadata":\{[^{}]*?),"duration":[-+.\deE]+/, "$1");

/** The project as the page holds it, as the text of its file. */
const inPage = (page) => page.tab.evaluate(() => new TextDecoder().decode(editor.host().save({ length: true }).text));

const clipsOf = ({ tracks: { overlay, main, audio } }) => [...overlay, main, ...audio].flatMap(({ elements }) => elements);

/** Where two texts go apart, with a little around it. */
function firstOther(one, other) {
	let at = 0;
	while (one[at] === other[at] && at < one.length) at++;
	return [one, other].map((text) => `…${text.slice(Math.max(0, at - 120), at + 60)}…`).join(" and ");
}

/** The same with the fields of each record in the order of the alphabet. */
const sorted = (text) => JSON.stringify(JSON.parse(text), (_, value) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value));

/**
 * Fails unless all three have the same project. The disk has it a moment after the last step. `made`: its clips were made
 * while the server had it open and the page read them from the file, so a field that came later can stand at another place
 * of its record in the two.
 */
export async function allTheSame(page, steps, id, { made = false } = {}) {
	const less = (text) => (made ? sorted(lengthless(text)) : lengthless(text));
	let text = "";
	for (const end = Date.now() + 10000; ; await page.wait(100)) {
		await page.settled();
		text = await inPage(page);
		if (less(text) === less(steps.stored(id))) break;
		if (Date.now() > end) throw Error(`the server keeps another project than the page has: ${firstOther(less(text), less(steps.stored(id)))}`);
	}
	const { scenes } = JSON.parse(text);
	let count = 0;
	for (const scene of scenes) {
		const clips = clipsOf(scene);
		const told = await steps.read(id, scene.id);
		if (told.clips !== clips.length) throw Error(`the agent is told of ${told.clips} clips in ${scene.id}, the page has ${clips.length}`);
		for (const { id: clip, startTime, duration, params } of clips) {
			const [, from, to] = new RegExp(` ${clip} \\S+ ([\\d.]+)-([\\d.]+)`).exec(told.text) ?? [];
			const off = Math.max(Math.abs(from - startTime / SECOND), Math.abs(to - (startTime + duration) / SECOND));
			if (!(off < 0.01)) throw Error(`the agent is told that ${clip} is at ${from} to ${to}, and it is at ${startTime / SECOND} for ${duration / SECOND}`);
			if (params.content && !told.text.includes(`"${params.content}"`)) throw Error(`the agent is not told that ${clip} says "${params.content}"`);
		}
		count += clips.length;
	}
	return `${count} clips in ${scenes.length} ${scenes.length > 1 ? "scenes" : "scene"}`;
}
