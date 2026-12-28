import { equal } from "../lib/checks.mjs";

/** Whether the browser has a real graphics card for the page, and not one made of software. */
const hasCard = (page) =>
	page.tab.evaluate(async () => {
		const adapter = await navigator.gpu?.requestAdapter();
		return !!adapter && !(adapter.info?.isFallbackAdapter ?? false);
	});

export default async function (page, check) {
	await check("the page starts", async () => {
		equal((await page.report()).clips, 10, "clips");
		const { kind } = await page.stats();
		equal(kind, (await hasCard(page)) ? "WebGPU" : "Canvas 2D", "drawing with");
		await page.look("window");
		return kind;
	});
	await check("it fills the window, also after a resize", async () => {
		const bottom = async () => {
			const text = await page.tab.evaluate(() =>
				editor.texts().find((run) => run.text === "Opened Trip"),
			);
			return text.y + text.h / 2;
		};
		equal(await bottom(), 720 - 27, "middle of the last row");
		await page.tab.setViewportSize({ width: 1100, height: 560 });
		await page.wait(300);
		equal(await bottom(), 560 - 27, "middle of the last row");
		await page.look("lower-window");
		await page.tab.setViewportSize({ width: 1100, height: 720 });
		await page.wait(300);
	});
	await check("every control has a name", async () => {
		const names = await page.tab.evaluate(() =>
			[
				...document.querySelectorAll(
					":is(#access, #bar, #path, #details) :is(button, input)",
				),
			].map((control) => control.ariaLabel ?? control.textContent),
		);
		const without = names.filter((name) => !name).length;
		if (without) throw Error(`${without} of ${names.length} have none`);
		return `${names.length} controls`;
	});
	await check("without a project it is empty and says what to do", async () => {
		const empty = await page.another({ project: null });
		equal((await empty.report()).clips, 0, "clips");
		if (
			!(await empty.texts()).some((text) => text.startsWith("Drop a project"))
		)
			throw Error("no hint");
		await empty.noTextTooWide();
		await empty.close();
	});
	await check(
		"when the module breaks down the page says so and stops",
		async () => {
			// Makes the module's `tell_surface` fail as a trap does, from `breakNow` on.
			const prepare = () => {
				const { instantiate } = WebAssembly;
				WebAssembly.instantiate = async (...args) => {
					const { module, instance } = await instantiate.apply(
						WebAssembly,
						args,
					);
					const tell_surface = (...words) => {
						if (window.breakNow) throw new WebAssembly.RuntimeError("made up");
						return instance.exports.tell_surface(...words);
					};
					return {
						module,
						instance: { exports: { ...instance.exports, tell_surface } },
					};
				};
			};
			const broken = await page.another({ prepare });
			await broken.tab.evaluate(() => {
				window.breakNow = true;
				editor.send({ kind: "note", text: "hello" });
				editor.send({ kind: "note", text: "again" });
			});
			await broken.wait(300);
			const says = await broken.tab.textContent("#error");
			if (!says.startsWith("The editor stopped."))
				throw Error(`it says "${says}"`);
			equal(await broken.report(), null, "report");
			const uncaught = broken.errors.filter((error) =>
				error.startsWith("Error"),
			);
			if (uncaught.length > 1) throw Error(uncaught[1]);
			await broken.close();
		},
	);
}
