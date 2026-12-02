import { getAuth } from "@/auth/server";
import { toNextJsHandler } from "better-auth/next-js";

let handler: ReturnType<typeof toNextJsHandler> | null = null;
/** Set up on the first request, so `next build` needs none of the sign-in services. */
const handle = () => {
	handler ??= toNextJsHandler(getAuth());
	return handler;
};

export const GET = (request: Request) => handle().GET(request);
export const POST = (request: Request) => handle().POST(request);
