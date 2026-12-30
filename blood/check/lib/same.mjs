// A person and an agent have one project: what the server keeps, what the page holds and what an agent is told by
// "read" are the same.

const SECOND = 120_000;

/** The server writes the length of a project in when it stores it. */
const less = (text) => text.replace(/("metadata":\{[^{}]*?),"duration":[-+.\deE]+/, "$1");

/** The project as the page holds it, as the text of its file. */
const inPage = (page) => page.tab.evaluate(() => new TextDecoder().decode(editor.host().save({ length: true }).text));

const clipsOf = ({ tracks: { overlay, main, audio } }) => [...overlay, main, ...audio].flatMap(({ elements }) => elements);

/** Fails unless all three have the same project. The disk has it a moment after the last step. */
export async function allTheSame(page, steps, id) {
	let text = "";
	for (const end = Date.now() + 10000; ; await page.wait(100)) {
		await page.settled();
		text = await inPage(page);
		if (less(text) === less(steps.stored(id))) break;
		if (Date.now() > end) throw Error("the server keeps another project than the page has");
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
