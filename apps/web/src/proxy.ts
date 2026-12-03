// Every request first: the server answers only to this machine's own names, so a website whose
// name was pointed at 127.0.0.1 (DNS rebinding) cannot read or change projects through it, and
// other sites' pages cannot call its API. BOPENCUT_ALLOWED_HOSTS adds names (comma-separated).
// Pages also may not be shown inside another site's frame (BOPENCUT_FRAME_ANCESTORS adds origins).
import { type NextRequest, NextResponse } from "next/server";
import { allowedHosts, frameHeaders, refusedRequest } from "@/agent/origin";

const extraHosts = allowedHosts(process.env.BOPENCUT_ALLOWED_HOSTS);
const pageHeaders = frameHeaders(process.env.BOPENCUT_FRAME_ANCESTORS);

export function proxy(request: NextRequest) {
	const refusal = refusedRequest({
		host: request.headers.get("host"),
		fetchSite: request.headers.get("sec-fetch-site"),
		path: request.nextUrl.pathname,
		extraHosts,
	});
	if (refusal) return new NextResponse(refusal, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
	const response = NextResponse.next();
	// Pages only: API answers keep their own headers (a media preview sets its own sandbox policy).
	const path = request.nextUrl.pathname;
	if (path !== "/api" && !path.startsWith("/api/"))
		for (const [name, value] of Object.entries(pageHeaders)) response.headers.set(name, value);
	return response;
}

export const config = {
	// Build assets are public code; everything else, pages and API alike, is checked.
	matcher: ["/((?!_next/static|_next/image).*)"],
};
