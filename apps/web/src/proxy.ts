// Every request first: the server answers only to this machine's own names, so a website whose
// name was pointed at 127.0.0.1 (DNS rebinding) cannot read or change projects through it, and
// other sites' pages cannot call its API. BOPENCUT_ALLOWED_HOSTS adds names (comma-separated).
import { type NextRequest, NextResponse } from "next/server";
import { allowedHosts, refusedRequest } from "@/agent/origin";

const extraHosts = allowedHosts(process.env.BOPENCUT_ALLOWED_HOSTS);

export function proxy(request: NextRequest) {
	const refusal = refusedRequest({
		host: request.headers.get("host"),
		fetchSite: request.headers.get("sec-fetch-site"),
		path: request.nextUrl.pathname,
		extraHosts,
	});
	if (refusal) return new NextResponse(refusal, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
	return NextResponse.next();
}

export const config = {
	// Build assets are public code; everything else, pages and API alike, is checked.
	matcher: ["/((?!_next/static|_next/image).*)"],
};
