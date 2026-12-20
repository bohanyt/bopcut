import type { ParamDefinition } from "@/params";
import { applyAlignedStroke } from "../stroke";
import { ellipseOutline, type MorphKey, morphedPath, morphParams } from "./morph";
import { STROKE_ALIGN_PARAM, strokeInset, type GraphicStrokeAlign } from "./shared";
import type { GraphicDefinition } from "../types";

interface EllipseParams {
	fill: string;
	stroke: string;
	strokeWidth: number;
	strokeAlign: GraphicStrokeAlign;
}

const ELLIPSE_PARAMS: ParamDefinition<(keyof EllipseParams & string) | MorphKey>[] = [
	{
		key: "fill",
		labelKey: "params.fill",
		type: "color",
		default: "#ffffff",
	},
	{
		key: "stroke",
		labelKey: "common.color",
		type: "color",
		default: "#000000",
		group: "stroke",
	},
	{
		key: "strokeWidth",
		labelKey: "common.width",
		type: "number",
		default: 0,
		min: 0,
		max: 64,
		step: 1,
		shortLabel: "W",
		group: "stroke",
		slider: { max: 32, curve: "quadratic" },
	},
	STROKE_ALIGN_PARAM,
	...morphParams("ellipse"),
];

export const ellipseGraphicDefinition: GraphicDefinition = {
	id: "ellipse",
	name: "Ellipse",
	nameKey: "shapes.ellipse",
	keywords: ["ellipse", "circle", "oval"],
	params: ELLIPSE_PARAMS,
	render({ ctx, params, width, height }) {
		const fill = String(params.fill ?? "#ffffff");
		const stroke = String(params.stroke ?? "#000000");
		const strokeWidth = Math.max(0, Number(params.strokeWidth ?? 0));
		const strokeAlign = (params.strokeAlign ?? "center") as GraphicStrokeAlign;
		const inset = strokeInset({ strokeAlign, strokeWidth });
		const centerX = width / 2;
		const centerY = height / 2;
		const radiusX = Math.max(1, width / 2 - inset);
		const radiusY = Math.max(1, height / 2 - inset);

		ctx.clearRect(0, 0, width, height);
		let path = morphedPath({ params, width, height, inset, own: ellipseOutline });
		if (!path) {
			path = new Path2D();
			path.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, Math.PI * 2);
		}
		ctx.fillStyle = fill;
		ctx.fill(path);

		if (strokeWidth > 0) {
			applyAlignedStroke({
				ctx,
				path,
				strokeWidth,
				strokeAlign,
				strokeColor: stroke,
			});
		}
	},
};
