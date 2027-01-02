// Breaks one thing of the cutouts, to see that their check says so.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const file = new URL("../../web/sources/cutout.js", import.meta.url);
const change = (from, to) => {
	const text = fs.readFileSync(file, "utf8");
	if (!text.includes(from)) throw Error(`it has no ${from}`);
	fs.writeFileSync(file, text.replace(from, () => to));
};
const byName = () => change("return `${read.clip}|${nth}`;", 'return `${read.clip}|${nth}|${cutoutOf(read)?.settings.get("mask", null)}`;');
const what = process.argv[2];
if (what === "before") fs.writeFileSync(file, execFileSync("git", ["show", "07f4f7a03:blood/web/sources/cutout.js"]));
if (what === "away") byName();
if (what === "whole") {
	byName();
	change("if (!last) return null;", "if (!last) return source && { source, mask: null };");
}
if (what === "first") change("(time <= mask.from + SAME || ", "(true || ");
