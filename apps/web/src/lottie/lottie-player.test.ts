import { expect, test } from "bun:test";
import { LOTTIE_MAX_BYTES, LOTTIE_NOT_LOTTIE, LOTTIE_TOO_LARGE } from "./lottie-file";
import { probeLottie } from "./lottie-player";

// Both are refused before the player (and its WebAssembly) is started.
test("an import refuses JSON that is not a Lottie animation, with the reason", async () => {
	const file = new File([JSON.stringify({ id: "p1", scenes: [] })], "project.json", { type: "application/json" });
	await expect(probeLottie(file)).rejects.toThrow(LOTTIE_NOT_LOTTIE);
});

test("an import refuses a Lottie larger than the limit without reading it", async () => {
	const file = new File([], "huge.lottie");
	Object.defineProperty(file, "size", { value: LOTTIE_MAX_BYTES + 1 });
	Object.defineProperty(file, "arrayBuffer", { value: () => { throw new Error("read"); } });
	await expect(probeLottie(file)).rejects.toThrow(LOTTIE_TOO_LARGE);
});
