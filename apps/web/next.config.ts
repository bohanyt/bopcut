import type { NextConfig } from "next";
import { withContentCollections } from "@content-collections/next";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { lstatSync, unlinkSync } from "node:fs";
import { PUBLIC_SITE } from "./src/site/brand";
import packageJson from "./package.json";

/** The build's commit (short), or the package version where git is missing: sent with feedback. */
function buildVersion(): string {
	try {
		const commit = execFileSync("git", ["rev-parse", "--short=8", "HEAD"], {
			cwd: __dirname,
			stdio: ["ignore", "pipe", "ignore"],
			windowsHide: true,
		}).toString().trim();
		if (/^[0-9a-f]{8}$/.test(commit)) return commit;
	} catch {}
	return packageJson.version;
}

const standalone = process.env.BOPENCUT_STANDALONE === "1";
const repositoryRoot = path.resolve(__dirname, "../..");

/**
 * Older versions had the repository as its own package, a link to itself that a later install leaves in place.
 * Tracing what a standalone build needs cannot go through a folder that holds itself, so the launcher's build failed.
 */
function dropSelfLink(): void {
	const link = path.join(repositoryRoot, "node_modules", "opencut");
	if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(link);
}
if (standalone) dropSelfLink();

const nextConfig: NextConfig = {
	devIndicators: false,
	env: { NEXT_PUBLIC_BOPCUT_VERSION: buildVersion() },
	// The privacy and terms pages live on bopcut's public site.
	async redirects() {
		return [
			{ source: "/privacy", destination: PUBLIC_SITE.privacy, permanent: false },
			{ source: "/terms", destination: PUBLIC_SITE.terms, permanent: false },
		];
	},
	compiler: {
		removeConsole: process.env.NODE_ENV === "production",
	},
	reactStrictMode: true,
	...(standalone && {
		output: "standalone",
		outputFileTracingRoot: repositoryRoot,
		turbopack: { root: repositoryRoot },
		// The Lottie player and 3D decoder routes read their files from node_modules by path, which tracing cannot see.
		outputFileTracingIncludes: {
			// On Windows the canvas library reads its text data from beside its .node file: without it, the first text the
			// server measures or draws ends the whole process.
			"/**": [
				"./node_modules/@napi-rs/canvas-win32-*/icudtl.dat",
				"../../node_modules/@napi-rs/canvas-win32-*/icudtl.dat",
			],
			"/api/lottie/player.wasm": [
				"./node_modules/@lottiefiles/dotlottie-web/dist/dotlottie-player.wasm",
				"../../node_modules/@lottiefiles/dotlottie-web/dist/dotlottie-player.wasm",
			],
			// The keys are globs: "[file]" would be one of four letters.
			"/api/model3d/decoders/*": [
				"./node_modules/three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js",
				"./node_modules/three/examples/jsm/libs/draco/gltf/draco_decoder.wasm",
				"./node_modules/three/examples/jsm/libs/basis/basis_transcoder.js",
				"./node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm",
				"../../node_modules/three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js",
				"../../node_modules/three/examples/jsm/libs/draco/gltf/draco_decoder.wasm",
				"../../node_modules/three/examples/jsm/libs/basis/basis_transcoder.js",
				"../../node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm",
			],
		},
		// Routes that read folders named at run time (the workspace, the data folder) make the tracing take in the whole
		// project. The server reads none of this: it is the source, what only a build needs, what the launcher copies
		// itself (public), and a checkout's own work.
		outputFileTracingExcludes: {
			"/**": [
				"./src/**", "./scripts/**", "./migrations/**", "./public/**", "./*.ts", "./*.mjs", "./*.jsonc", "./*.toml", "./components.json", "./tsconfig.json", "./test-wasm-setup.js",
				"./node_modules/typescript/**", "./node_modules/@content-collections/**", "./node_modules/opencut-wasm/**",
				"../../workspace/**", "../../docs/**", "../../rust/**", "../../script/**",
			],
		},
		// CI type-checks every change before it reaches main: a launcher build skips Next's second check (about 43 s).
		typescript: { ignoreBuildErrors: true },
	}),
	serverExternalPackages: ["@napi-rs/canvas"],
	images: {
		remotePatterns: [
			{
				protocol: "https",
				hostname: "plus.unsplash.com",
			},
			{
				protocol: "https",
				hostname: "images.unsplash.com",
			},
			{
				protocol: "https",
				hostname: "images.marblecms.com",
			},
			{
				protocol: "https",
				hostname: "lh3.googleusercontent.com",
			},
			{
				protocol: "https",
				hostname: "avatars.githubusercontent.com",
			},
			{
				protocol: "https",
				hostname: "api.iconify.design",
			},
			{
				protocol: "https",
				hostname: "api.simplesvg.com",
			},
			{
				protocol: "https",
				hostname: "api.unisvg.com",
			},
			{
				protocol: "https",
				hostname: "cdn.brandfetch.io",
			},
		],
	},
};

export default withContentCollections(nextConfig);
