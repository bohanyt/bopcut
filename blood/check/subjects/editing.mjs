import { equal } from "../lib/checks.mjs";
import { FILM, TITLES, TRACKS } from "../lib/page.mjs";
import { clip, simple, track, video } from "../lib/project.mjs";

export default async function (page, check) {
	const { tab } = page;
	const span = async (name) =>
		(await page.clip(name)).says.slice(name.length + 2);
	const undoIsOff = async () => {
		const off = await tab.evaluate(
			() =>
				[...document.querySelectorAll("#access button")].find(
					(button) => button.ariaLabel === "Undo",
				).disabled,
		);
		equal(off, true, "Undo is off");
	};

	await check(
		"a clip moves, snaps to the end of another, and undoes",
		async () => {
			// "Reaction" starts at 11 s, 612 points; "Boss fight" ends at 10.5 s.
			await page.drag([700, FILM], [680 + 3, FILM]);
			equal(await span("Reaction"), "0:10.5 to 0:15.5", "after snapping");
			await page.key("Control+z");
			equal(await span("Reaction"), "0:11.0 to 0:16.0", "after undo");
			await undoIsOff();
		},
	);
	await check("the line of the snap shows only during the drag", async () => {
		const snapped = async (name) => {
			const pixel = await page.look(name);
			const [red, green, blue] = await pixel(592, TRACKS - 6);
			return red > 180 && green > 140 && blue < 160;
		};
		await page.drag([700, FILM], [683, FILM], { drop: false });
		equal(await snapped("snap"), true, "line while dragging");
		await tab.mouse.up();
		await page.wait();
		equal(await snapped("dropped"), false, "line afterwards");
		await page.key("Control+z");
	});
	await check("both edges of a clip trim it", async () => {
		await page.drag([612 + 2, FILM], [632 + 2, FILM]);
		equal(await span("Reaction"), "0:11.5 to 0:16.0", "from the left");
		await page.drag([812 - 2, FILM], [792 - 2, FILM]);
		equal(await span("Reaction"), "0:11.5 to 0:15.5", "from the right");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(await span("Reaction"), "0:11.0 to 0:16.0", "after undo");
	});
	await check("Escape during a drag puts the clip back", async () => {
		await page.drag([700, FILM], [760, FILM], { drop: false });
		if ((await span("Reaction")).startsWith("0:11.0"))
			throw Error("the clip did not move");
		await page.key("Escape");
		equal(await span("Reaction"), "0:11.0 to 0:16.0", "after Escape");
		await tab.mouse.move(800, FILM);
		await tab.mouse.up();
		await page.wait();
		equal(await span("Reaction"), "0:11.0 to 0:16.0", "after letting go");
		await undoIsOff();
	});
	await check("S cuts the selected clip at the playhead", async () => {
		await page.click(700, FILM);
		await page.seek(13000);
		await page.key("s");
		equal((await page.report()).clips, 11, "clips");
		equal(await span("Reaction"), "0:11.0 to 0:13.0", "the first part");
		await page.key("Control+z");
	});
	await check("a press with Ctrl selects more than one clip", async () => {
		await page.click(700, FILM);
		await tab.keyboard.down("Control");
		await page.click(580, FILM);
		await tab.keyboard.up("Control");
		equal((await page.report()).selected, 2, "selected clips");
		await page.drag([700, FILM], [760, FILM]);
		equal(await span("Reaction"), "0:12.5 to 0:17.5", "the held one");
		equal(await span("Boss fight"), "0:09.5 to 0:12.0", "the other one");
		await page.key("Control+z");
	});
	await check("a clip goes to another track in one drag", async () => {
		await page.openProject(
			simple(
				[
					clip("a", "One", video("m1"), 0, 4000),
					clip("b", "Two", video("m2"), 5000, 4000),
				],
				[track("v", "Above", "video", [])],
			),
		);
		const before = await page.clip("Two");
		await page.drag([450, FILM], [450, TITLES], { drop: false });
		await tab.mouse.move(490, TITLES);
		await tab.mouse.up();
		await page.wait();
		const after = await page.clip("Two");
		if (after.y >= before.y) throw Error(`y from ${before.y} to ${after.y}`);
		equal(await span("Two"), "0:06.0 to 0:10.0", "its time");
		await page.key("Control+z");
		equal((await page.clip("Two")).y, before.y, "y after undo");
		await undoIsOff();
	});
}
