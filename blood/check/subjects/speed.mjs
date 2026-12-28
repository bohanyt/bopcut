// What the page costs: the way to the first frame, and scrolling 3,000 clips with pictures. The numbers
// are printed; nothing here fails on a slow computer.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { big } from "../lib/project.mjs";
import { scroll } from "./many.mjs";

/** Everything the page fetched, and when its first frame was there. */
const start = () => {
	const all = [
		...performance.getEntriesByType("navigation"),
		...performance.getEntriesByType("resource"),
	];
	const sum = (of) => all.reduce((bytes, entry) => bytes + of(entry), 0);
	return {
		files: all.length,
		bytes: sum((entry) => entry.decodedBodySize),
		sent: sum((entry) => entry.transferSize),
		ms: editor.firstFrameAt,
	};
};

export default async function (first, check) {
	const page = await first.another({ project: null });
	const { tab } = page;
	await check("from the address to the first frame", async () => {
		const { files, bytes, sent, ms } = await tab.evaluate(start);
		return `${files} files, ${bytes} bytes, ${sent} sent, ${ms.toFixed(1)} ms`;
	});
	await check("3,000 clips with pictures scroll", async () => {
		await page.openProject(big(3000));
		equal((await page.report()).clips, 3000, "clips");
		page.zoom = 1;
		for (; page.zoom < 7; page.zoom++) await page.press("Zoom in");
		await page.settle();
		const result = await tab.evaluate(scroll, [600, FILM]);
		await page.settle();
		const { pictures, missing, kind } = await page.stats();
		if (!pictures || missing)
			throw Error(`${missing} of ${pictures} pictures missing`);
		return `${result}, ${pictures} pictures, ${kind}`;
	});
	await check("no errors in the page", () => page.noErrors());
	await page.close();
}
