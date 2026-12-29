// Pictures and links that are dragged out of another tab.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";

export default async function (page, check) {
	const { tab } = page;
	/** Lets go of what another tab gives over the timeline: `{ "text/html": "...", ... }`. */
	const drop = (gives) =>
		tab.evaluate(
			([x, y, gives]) => {
				const dataTransfer = new DataTransfer();
				for (const [kind, text] of Object.entries(gives)) dataTransfer.setData(kind, text);
				const surface = document.getElementById("surface");
				for (const kind of ["dragover", "drop"]) surface.dispatchEvent(new DragEvent(kind, { clientX: x, clientY: y, bubbles: true, cancelable: true, dataTransfer }));
			},
			[952, FILM, gives],
		);
	const data = await tab.evaluate(() => {
		const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 36 });
		canvas.getContext("2d").fillRect(0, 0, 32, 36);
		return canvas.toDataURL("image/png");
	});

	await check("a picture of a page becomes a clip where it was dropped", async () => {
		const { clips } = await page.report();
		await drop({ "text/html": `<meta charset="utf-8"><img src="${data}" onerror="window.ran = true">`, "text/uri-list": data });
		await page.until((wanted) => editor.report().clips === wanted, "the clip of the picture", 20000, clips + 1);
		if (await tab.evaluate(() => window.ran === true || !!document.querySelector("img[onerror]"))) throw Error("a piece of the other page got into this one");
	});

	await check("what is dragged is told apart: the picture itself, the large one of a search, or a video", async () => {
		const got = await tab.evaluate(async (data) => {
			const { draggedIn } = await import("./drop-parse.js");
			const of = (gives) => {
				const dataTransfer = new DataTransfer();
				for (const [kind, text] of Object.entries(gives)) dataTransfer.setData(kind, text);
				const { files, picture, instead, link } = draggedIn(dataTransfer);
				return [files?.map(({ name }) => name).join(), picture, instead?.name, link].map((one) => one || "-").join(" ");
			};
			return [
				of({ "text/html": '<a href="/wiki/x"><img src="https://pictures.test/a.jpg?w=9"></a>', "text/uri-list": "https://pages.test/wiki/x" }),
				of({ "text/html": `<img src="${data}">`, "text/uri-list": "https://search.test/imgres?imgurl=https%3A%2F%2Fpictures.test%2Flarge.jpg&x=1" }),
				of({ "text/html": '<img src="https://pictures.test/still.jpg">', "text/uri-list": "https://www.youtube.com/watch?v=1" }),
				of({ "text/uri-list": "https://pictures.test/b.webp?x=1" }),
				of({ "text/plain": "https://pages.test/film" }),
				of({ "text/html": "<b>words</b>", "text/plain": "words" }),
			];
		}, data);
		const wanted = [
			"- https://pictures.test/a.jpg?w=9 - -",
			"- https://pictures.test/large.jpg picture.png -",
			"- - - https://www.youtube.com/watch?v=1",
			"- https://pictures.test/b.webp?x=1 - -",
			"- - - https://pages.test/film",
			"- - - -",
		];
		for (const [at, one] of wanted.entries()) equal(got[at], one, `drag ${at + 1}`);
	});
	await page.settle();
}
