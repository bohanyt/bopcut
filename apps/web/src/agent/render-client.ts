import { launchBrowser, type BrowserExit, type RunningBrowser } from "./hidden-browser";
import { renderGpuWorkaround } from "./render-gpu";
import { isDrawing, renderTimeoutMessage, waitingForRender } from "./render-timeout";

/** Reads a render answer of /api/agent/cli/render (stages, a hidden browser launch, the result), for the CLI and the MCP server. */

/** A browser that ends this fast on its own did not run the page: something took its launch over. */
const QUICK_EXIT_MS = 5000;
/** How long after its browser went down the server may ask for another one, to go on with the export. */
const START_AGAIN_MS = 5000;
/** The exit code of a Chrome or Edge that found another one still running on its profile. */
const PROFILE_IN_USE = 21;
/** How often and how long it tries again then: on a busy computer the one before it takes a while to go. */
const PROFILE_RETRY = { everyMs: 1000, forMs: 45_000 };
/** How long a browser may run without its page asking for the job, before another one takes its place. */
const PAGE_MS = 60_000;

export function hiddenBrowserExitMessage(exit: BrowserExit | void): string {
	if (exit?.error) return `The hidden browser could not start (${exit.error}). Set BOPENCUT_BROWSER to an installed Chrome or Edge, or open the project in the editor and retry.`;
	const how = exit
		? ` (${exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code}`} after ${(exit.afterMs / 1000).toFixed(1)} s)`
		: "";
	if (exit?.code === PROFILE_IN_USE) {
		return `The hidden browser could not start${how}: another one still runs on its profile. Close other hidden browsers, or open the project in the editor and retry.`;
	}
	if (exit && !exit.signal && exit.code === 0 && exit.afterMs < QUICK_EXIT_MS) {
		return `The hidden browser exited${how} on its own, which it does not do while it renders. Often another process of that browser took the launch over: one already running on the same profile, or one a browser policy makes take it (HeadlessModeEnabled turned off, or UserDataDir forced; see edge://policy or chrome://policy). Close other hidden browsers, set BOPENCUT_BROWSER to another Chrome or Edge, or open the project in the editor and retry.`;
	}
	return `The hidden browser exited${how}. Open the project in the editor and retry. ${renderGpuWorkaround}`;
}

export async function runRender(response: Response, { timeoutMs, signal: interrupt, launch = launchBrowser, progress = console.error, startAgainMs = START_AGAIN_MS,
	profileRetry = PROFILE_RETRY, pageMs = PAGE_MS }: {
	timeoutMs: number;
	signal: AbortSignal;
	launch?: typeof launchBrowser;
	progress?: (stage: string) => void;
	startAgainMs?: number;
	profileRetry?: { everyMs: number; forMs: number };
	pageMs?: number;
}): Promise<Record<string, unknown>> {
	let stage: string | undefined;
	let browser: RunningBrowser | undefined;
	let exited = false;
	let exit: BrowserExit | void = undefined;
	let gone: ReturnType<typeof setTimeout> | undefined;
	let late: ReturnType<typeof setTimeout> | undefined;
	let drawing = false;
	/** The page of the running browser has asked for its job: the server's first stage after the launch. */
	let asked = false;
	let closed = false;
	const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
	const stall = new AbortController();
	const signal = AbortSignal.any([interrupt, stall.signal]);
	let deadline: ReturnType<typeof setTimeout> | undefined;
	const resetDeadline = () => {
		clearTimeout(deadline);
		deadline = setTimeout(() => stall.abort(new Error(renderTimeoutMessage(timeoutMs, stage ?? waitingForRender))), timeoutMs);
	};
	const abort = () => { void reader.cancel().catch(() => {}); };
	signal.addEventListener("abort", abort, { once: true });
	resetDeadline();
	const open = (url: string, profile: string, { since = Date.now(), second = false } = {}) => {
		const started = launch(url, profile);
		browser = started;
		asked = false;
		clearTimeout(late);
		// It runs, but its page never came up: without this the render would wait for it until its time is up.
		late = setTimeout(async () => {
			if (browser !== started || asked) return;
			browser = undefined;
			try {
				await started.stop();
				if (closed) return;
				if (second) throw new Error(`The hidden browser started twice without opening its page. The computer may be too busy: retry later, or open the project in the editor and retry. ${renderGpuWorkaround}`);
				open(url, profile, { second: true });
			} catch (error) {
				stall.abort(error);
			}
		}, second ? pageMs * 2 : pageMs);
		void started.exited.then((outcome) => {
			if (browser !== started) return;
			clearTimeout(late);
			if (outcome?.code === PROFILE_IN_USE && !asked && Date.now() - since < profileRetry.forMs) {
				gone = setTimeout(() => {
					try { open(url, profile, { since, second }); } catch (error) { stall.abort(error); }
				}, profileRetry.everyMs);
				return;
			}
			gone = setTimeout(() => { exit = outcome; exited = true; abort(); }, drawing ? startAgainMs : 0);
		});
	};
	try {
		let pending = "";
		for (;;) {
			signal.throwIfAborted();
			const { value, done } = await reader.read().catch((cause) => {
				throw new Error(`Lost the editor server connection while ${stage ?? waitingForRender}.`, { cause });
			});
			signal.throwIfAborted();
			if (exited) throw new Error(hiddenBrowserExitMessage(exit));
			if (done) throw new Error(`The editor server stopped while ${stage ?? waitingForRender}.`);
			pending += value;
			const lines = pending.split("\n");
			pending = lines.pop()!;
			for (const line of lines) {
				const event = JSON.parse(line);
				const nextStage: unknown = event.stage;
				if (typeof nextStage === "string" && nextStage) {
					asked = true;
					clearTimeout(late);
				}
				if (typeof nextStage === "string" && nextStage && nextStage !== stage) {
					stage = nextStage;
					drawing ||= isDrawing(stage);
					resetDeadline();
					progress(stage);
				}
				if (event.launch) {
					// The browser before it went down; nothing of it may still hold the profile.
					await browser?.stop();
					clearTimeout(gone);
					open(event.launch, event.profile);
				}
				if (event.result) return event.result;
			}
		}
	} catch (error) {
		if (signal.aborted) throw signal.reason;
		throw error;
	} finally {
		closed = true;
		clearTimeout(deadline);
		clearTimeout(late);
		clearTimeout(gone);
		signal.removeEventListener("abort", abort);
		const last = browser;
		// Ended from here on: its exit is no reason to wait for another one.
		browser = undefined;
		await Promise.all([reader.cancel().catch(() => {}), last?.stop()]);
	}
}

/** A render result that is a failure: an error, or frames of which none could be rendered. */
export function renderFailed(command: string, result: Record<string, unknown>) {
	return !!result.error || result.status === "error" || (command === "frames" && Array.isArray(result.files) && !result.files.length && Array.isArray(result.errors) && result.errors.length > 0);
}
