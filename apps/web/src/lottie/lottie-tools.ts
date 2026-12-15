/** The Lottie player code (lottie-player.ts), loaded once, with the first Lottie imported or drawn. */
type LottieTools = typeof import("./lottie-player");
let tools: LottieTools | undefined;
let loading: Promise<LottieTools> | undefined;

/** Loads the player code (again after a failed load). */
export function loadLottieTools(): Promise<LottieTools> {
	loading ??= import("./lottie-player").then(
		(module) => (tools = module),
		(error: unknown) => {
			loading = undefined;
			throw error;
		},
	);
	return loading;
}

/** The player code if it is loaded already: no Lottie can be drawn before it is. */
export const loadedLottieTools = (): LottieTools | undefined => tools;
