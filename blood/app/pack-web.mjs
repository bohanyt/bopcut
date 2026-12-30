// Puts the editor without its server into a folder that can go on a website as it is:
//
//   node app/pack-web.mjs --editor editor.wasm --packages node_modules --out OUT [--under PATH]
//
//   index.html            the first page (home.html)
//   web/index.html        the editor
//   app.webmanifest       for a window of its own
//   notices/index.html    whose the parts are
//   404.html              without it some hosts answer the first page for every address that is not there
//   files-<sum>/          everything else: another content is another address, so a browser may keep it for good
//   _headers              what the host sends with each, in the form Cloudflare Pages reads
//
// All addresses are relative, so OUT also works under a path. Only `_headers` has whole ones, and has to lie at the top
// of the site: with `--under PATH` everything else goes into OUT/PATH, and the rules name it.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { blood, filesIn, isLoaded, NOTICES, put, takePackages, tellSize, withImports } from "./pack-parts.mjs";

/** Cloudflare Pages takes no file that is larger, and not more of them. */
const LARGEST = 25 * 1024 * 1024;
const MOST = 20_000;

const { values: asked } = parseArgs({ options: Object.fromEntries(["editor", "packages", "out", "under"].map((name) => [name, { type: "string" }])) });
for (const name of ["editor", "packages", "out"]) if (!asked[name]) throw Error(`--${name} is missing`);
const under = (asked.under ?? "").replace(/^\/+|\/+$/g, "");
if (under && !/^[\w./-]+$/.test(under)) throw Error(`--under ${asked.under}: letters, digits, "-", "_", "." and "/"`);
if (existsSync(asked.out)) throw Error(`${asked.out} is there already`);
const top = join(asked.out, under);
const making = join(top, "files");

// The library that hears speech is not taken: its models come from the editor's own server.
const isPage = (path) => isLoaded(path) && basename(path) !== "lib" && ![".html", ".ps1"].some((ending) => path.endsWith(ending));
cpSync(join(blood, "web"), join(making, "web"), { recursive: true, filter: isPage });
put(asked.editor, join(making, "web", "editor.wasm"));
// Not "node_modules": the tool that puts a folder on Cloudflare leaves folders of that name out.
const { imports, used } = takePackages({ web: join(making, "web"), packages: asked.packages, to: join(making, "packages") });

// One sum for all of them: they ask for each other by names that stay the same.
const sum = createHash("sha256");
for (const [name] of filesIn(making).sort(([a], [b]) => (a < b ? -1 : 1))) sum.update(`${name}\n`).update(readFileSync(join(making, name)));
const stamp = `files-${sum.digest("hex").slice(0, 12)}`;
renameSync(making, join(top, stamp));

/** Every address in a page that `how` knows leads into the stamped folder. Fails when it has not `many` of them. */
function lead(html, how, to, many) {
	let count = 0;
	const out = html.replace(how, (_, before, name) => {
		if (!existsSync(join(top, stamp, "web", name))) throw Error(`the page asks for ${name}, and it is not there`);
		count++;
		return `${before}${to}/${name}`;
	});
	if (count < many) throw Error(`${count} addresses found, ${many} expected`);
	return out;
}
const editor = lead(readFileSync(join(blood, "web", "index.html"), "utf8"), /((?:href|src)=")([\w./-]+\.(?:css|js))(?=")/g, `../${stamp}/web`, 4);
mkdirSync(join(top, "web"));
writeFileSync(join(top, "web", "index.html"), withImports(editor, Object.fromEntries(Object.entries(imports).map(([name, file]) => [name, `../${stamp}/packages/${file}`]))));
writeFileSync(join(top, "index.html"), lead(readFileSync(join(blood, "app", "home.html"), "utf8"), /(["'])(?:\.\/)?web\/([\w./-]+\.(?:css|js|webp))(?=["'])/g, `./${stamp}/web`, 11));

writeFileSync(
	join(top, "app.webmanifest"),
	JSON.stringify({ name: "bopcut", short_name: "bopcut", start_url: "./", scope: "./", display: "standalone", background_color: "#16181c", theme_color: "#16181c", icons: [{ src: `${stamp}/web/icon.webp`, sizes: "256x256", type: "image/webp", purpose: "any" }] }),
);
const escaped = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const pageOf = (title, inside) => `<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width">\n<title>${title}</title>\n<style>body { margin: 0 auto; max-width: 80ch; padding: 24px; background: #16181c; color: #e8eaee; font: 15px/1.5 system-ui, sans-serif; } pre { white-space: pre-wrap; font-size: 13px; }</style>\n${inside}\n</html>\n`;
const notices = [...NOTICES, ...used.map(({ pack, version, licence }) => [`${pack} ${version}`, licence])];
mkdirSync(join(top, "notices"));
writeFileSync(join(top, "notices", "index.html"), pageOf("Licenses", notices.map(([name, from]) => `<h2>${name}</h2>\n<pre>${escaped(readFileSync(from, "utf8"))}</pre>`).join("\n")));
writeFileSync(join(top, "404.html"), pageOf("Nothing here", "<p>There is nothing at this address.</p>"));

const at = under ? `/${under}` : "";
writeFileSync(
	join(asked.out, "_headers"),
	`# A page that shares nothing with other sites may use several threads.
${at}/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: same-origin
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  ! Referrer-Policy
  Referrer-Policy: same-origin
  ! Cache-Control
  Cache-Control: no-cache
# Another content has another address.
${at}/${stamp}/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`,
);

const files = filesIn(asked.out);
tellSize(files);
const large = files.filter(([, bytes]) => bytes > LARGEST);
if (large.length) throw Error(`Larger than 25 MB, which Cloudflare Pages refuses: ${large.map(([name]) => name).join(", ")}`);
if (files.length > MOST) throw Error(`${files.length} files, and Cloudflare Pages takes ${MOST}`);
console.log(`The folder is ${asked.out}${under ? `, the page at /${under}/` : ""}. Its largest file has ${(files[0][1] / 1e6).toFixed(1)} MB of 25 MB.`);
