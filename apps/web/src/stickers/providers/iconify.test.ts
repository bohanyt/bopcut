import { afterEach, expect, spyOn, test } from "bun:test";
import { iconifyProvider } from "./iconify";

let fetchSpy: ReturnType<typeof spyOn> | null = null;
afterEach(() => {
	fetchSpy?.mockRestore();
	fetchSpy = null;
});

const names = (result: Awaited<ReturnType<typeof iconifyProvider.browse>>) => result.sections[0].items.map((item) => item.name);

test("the Icons tab lists Lucide's icons from the collection, popular ones first, asking once", async () => {
	const urls: string[] = [];
	let fail = true;
	fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
		urls.push(String(input));
		if (fail) return new Response("busy", { status: 503 });
		return Response.json({
			prefix: "lucide", total: 6,
			uncategorized: ["a-arrow-down", "activity", "heart", "zap", "not valid!", "star"],
			categories: { Arrows: ["arrow-right", "a-arrow-down"] },
			hidden: ["smile"],
		});
	}) as never);

	// A failed read is not kept: the next browse asks again.
	await expect(iconifyProvider.browse({ options: {} })).rejects.toThrow();
	fail = false;
	const first = await iconifyProvider.browse({ options: {} });
	expect(names(first)).toEqual(["lucide:heart", "lucide:star", "lucide:arrow-right", "lucide:zap", "lucide:a-arrow-down", "lucide:activity"]);
	expect(first.sections[0].hasMore).toBe(false);
	expect(first.sections[0].items[0].previewUrl).toBe("https://api.iconify.design/lucide/heart.svg");
	expect(urls).toEqual(["https://api.iconify.design/collection?prefix=lucide", "https://api.iconify.design/collection?prefix=lucide"]);

	// The All tab's row asks for a few; the list is not read again.
	const row = await iconifyProvider.browse({ options: { limit: 2 } });
	expect(names(row)).toEqual(["lucide:heart", "lucide:star"]);
	expect(row.sections[0].hasMore).toBe(true);
	expect(urls).toHaveLength(2);
});
