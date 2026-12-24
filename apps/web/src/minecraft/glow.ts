// Which blocks give light, how much (as in the game, 0 to 15) and in which color.
import type { Block } from "./building";

const FIRE = "#ffb066", WARM = "#ffd08a", SOUL = "#6fe3ec", COOL = "#cfeaff";
const GLOWS: Record<string, [level: number, color: string]> = {
	torch: [14, FIRE], wall_torch: [14, FIRE], soul_torch: [10, SOUL], soul_wall_torch: [10, SOUL], copper_torch: [14, "#a8f0a0"], copper_wall_torch: [14, "#a8f0a0"], redstone_torch: [7, "#ff4a30"], redstone_wall_torch: [7, "#ff4a30"],
	lantern: [15, FIRE], soul_lantern: [10, SOUL], glowstone: [15, WARM], sea_lantern: [15, COOL], shroomlight: [15, FIRE], jack_o_lantern: [15, FIRE], end_rod: [14, "#fff2f8"], beacon: [15, COOL], conduit: [15, COOL],
	fire: [15, FIRE], soul_fire: [10, SOUL], lava: [15, "#ff7a2e"], magma_block: [3, "#ff6a20"], crying_obsidian: [10, "#9a4dff"], nether_portal: [11, "#a04dff"], glow_lichen: [7, "#a8d8b8"], ochre_froglight: [15, WARM], verdant_froglight: [15, "#d8ffd0"], pearlescent_froglight: [15, "#ffd8f4"], amethyst_cluster: [5, "#c79bff"],
};
/** Blocks that glow only while they are lit. */
const LIT: Record<string, [level: number, color: string]> = { redstone_lamp: [15, WARM], campfire: [15, FIRE], soul_campfire: [10, SOUL], furnace: [13, FIRE], blast_furnace: [13, FIRE], smoker: [13, FIRE], redstone_ore: [9, "#ff4a30"], deepslate_redstone_ore: [9, "#ff4a30"] };

export function glowOf({ name, props }: Block): { level: number; color: string } | null {
	if (name.endsWith("redstone_torch") && props.lit === "false") return null;
	if (name.endsWith("redstone_wall_torch") && props.lit === "false") return null;
	const found = GLOWS[name] ?? (props.lit === "true" ? LIT[name] ?? (name.endsWith("candle") ? [3 * Number(props.candles ?? 1), FIRE] as const : name.endsWith("candle_cake") ? [3, FIRE] as const : name.endsWith("copper_bulb") ? [15, WARM] as const : undefined) : undefined)
		?? (props.berries === "true" ? [14, WARM] as const : undefined);
	return found ? { level: found[0], color: found[1] } : null;
}
