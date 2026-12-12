import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/auth/rate-limit";
import { submitFeedback, MAX_MESSAGE_LENGTH } from "@/feedback";
import { isForeignOrigin } from "@/agent/origin";
import { readJsonLimited, TOO_LARGE } from "@/agent/request-body";

const submitSchema = z.object({
	message: z
		.string()
		.min(1, "Message is required")
		.max(MAX_MESSAGE_LENGTH, "Message too long"),
});

export async function POST(request: NextRequest) {
	// Only the editor's own page: another local server's page counts as the same site to the browser.
	if (isForeignOrigin(request)) return NextResponse.json({ error: "Origin refused" }, { status: 403 });
	const { limited } = await checkRateLimit({ request });
	if (limited) {
		return NextResponse.json({ error: "Too many requests" }, { status: 429 });
	}

	// A message of at most MAX_MESSAGE_LENGTH characters and a few fields: 256 KB is plenty.
	const body = await readJsonLimited(request, 256 * 1024);
	if (body === TOO_LARGE) return NextResponse.json({ error: "Message too long" }, { status: 413 });
	const result = submitSchema.safeParse(body);

	if (!result.success) {
		return NextResponse.json(
			{ error: "Invalid input", details: result.error.flatten().fieldErrors },
			{ status: 400 },
		);
	}

	const entry = await submitFeedback(result.data);
	return NextResponse.json({ entry }, { status: 201 });
}
