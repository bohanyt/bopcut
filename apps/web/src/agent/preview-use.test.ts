import { expect, mock, test } from "bun:test";
import { previewDraws, watchHiddenExport } from "./preview-use";
import { tabStreamClosed, tabStreamMessage, tabStreamOpened } from "./tab-stream";

test("the preview says it draws only while an export runs in the hidden browser, and now and then", () => {
	const request = mock(async () => new Response(null, { status: 204 }));
	const draw = (now: number) => previewDraws({ now, request: request as unknown as typeof fetch });
	const stream = { projectId: "p", tab: "t" };
	const stop = watchHiddenExport();
	tabStreamOpened(stream);
	try {
		draw(0);
		expect(request).toHaveBeenCalledTimes(0);
		tabStreamMessage("p", "hidden-export", true);
		for (let now = 10; now < 5000; now += 33) draw(now);
		expect(request).toHaveBeenCalledTimes(2);
		expect(request.mock.calls[0] as unknown[]).toEqual(["/api/agent/preview-use", { method: "POST" }]);
		tabStreamMessage("p", "hidden-export", false);
		draw(9000);
		// A stream that broke may have missed the end; the server tells a new one.
		tabStreamMessage("p", "hidden-export", true);
		tabStreamClosed(stream);
		draw(19_000);
		expect(request).toHaveBeenCalledTimes(2);
	} finally {
		tabStreamClosed(stream);
		stop();
	}
});
