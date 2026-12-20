/** Says which program answers here, so the launcher can tell bopcut from another one on the same port (script/start-local.mjs). */
export async function GET() {
	return Response.json({ app: "bopcut", build: process.env.BOPCUT_BUILD ?? null });
}
