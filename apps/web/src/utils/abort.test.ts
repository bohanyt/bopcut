import { expect, test } from "bun:test";
import { waitAtMost } from "./abort";

test("waitAtMost ends with the work, or when the time runs out, and never rejects", async () => {
	const order: string[] = [];
	await waitAtMost(Promise.resolve().then(() => order.push("work")), 60_000);
	expect(order).toEqual(["work"]);
	const started = performance.now();
	await waitAtMost(new Promise(() => {}), 20);
	expect(performance.now() - started).toBeGreaterThanOrEqual(15);
	await waitAtMost(Promise.reject(new Error("failed")), 60_000);
});
