import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const read = (file: string) => readFileSync(path.join(import.meta.dir, file), "utf8");
/** Every z layer in some text: z-300 and z-[300] alike. */
const layers = (text: string) => [...text.matchAll(/(?<![\w-])z-\[?(\d+)\]?(?![\w-])/g)].map((match) => Number(match[1]));

/** The highest layer of a sheet or dialog, overlay included. */
const modal = () => Math.max(...layers(read("./sheet.tsx")), ...layers(read("./dialog.tsx")), ...layers(read("./alert-dialog.tsx")));

// The floating parts in each file (menu, sub-menu, picker, tooltip), each carrying its own layer.
const floating: Record<string, number> = {
	"./dropdown-menu.tsx": 2,
	"./context-menu.tsx": 2,
	"./menubar.tsx": 2,
	"./popover.tsx": 1,
	"./select.tsx": 1,
	"./tooltip.tsx": 1,
	"./hover-card.tsx": 1,
};

test("menus, pickers and tooltips open above a sheet or dialog, so the ones inside them can be seen and tapped", () => {
	// On a phone, the Properties and Assets panels sit in a sheet; a menu under its overlay cannot be reached.
	const top = modal();
	expect(Number.isFinite(top)).toBe(true);
	const wrong: string[] = [];
	for (const [file, parts] of Object.entries(floating)) {
		const found = layers(read(file));
		if (found.length !== parts || found.some((layer) => layer <= top)) {
			wrong.push(`${file}: ${found.map((layer) => `z-${layer}`).join(" ") || "no layer"}`);
		}
	}
	expect(wrong).toEqual([]);
});

test("no screen gives one of those menus its own layer, which would replace the shared one", () => {
	const source = path.resolve(import.meta.dir, "../..");
	const own = path.join(source, "components", "ui");
	// The opening tag of a floating part, up to its first ">" (an arrow function's "=>" stays inside).
	const tag = /<(?:DropdownMenu|DropdownMenuSub|ContextMenu|ContextMenuSub|Menubar|Popover|Select|Tooltip|HoverCard)Content\b((?:=>|[^>])*)>/g;
	const lowered: string[] = [];
	for (const entry of readdirSync(source, { recursive: true, encoding: "utf8" })) {
		const file = path.join(source, entry);
		if (!file.endsWith(".tsx") || file.startsWith(own)) continue;
		for (const match of readFileSync(file, "utf8").matchAll(tag)) {
			const found = layers(match[1]);
			if (found.length > 0) lowered.push(`${entry}: z-${found.join(" z-")}`);
		}
	}
	expect(lowered).toEqual([]);
});
