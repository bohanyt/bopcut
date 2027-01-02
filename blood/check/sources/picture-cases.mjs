// The shapes the graphics painter is checked with. Places are pixels of the layer's box, from its top left.

const RED = "#ff0000ff";
const BLUE = "#0000ffff";
const WHITE = "#ffffffff";
const NONE = null;

export const SHAPES = [];
const add = (name, kind, settings, rest = {}) => SHAPES.push({ name, kind, settings, width: 300, height: 200, ...rest });

add("rectangle", "rectangle", { fill: RED }, { area: 60000, at: [[150, 100, RED], [2, 2, RED]] });
add("rectangle-round", "rectangle", { fill: RED, cornerRadius: 50 }, { area: 60000 - (4 - Math.PI) * 100 * 100, at: [[3, 3, NONE]] });
add("rectangle-line-middle", "rectangle", { fill: RED, stroke: BLUE, strokeWidth: 20 }, { at: [[-5, 100, BLUE], [5, 100, BLUE], [15, 100, RED]] });
add("rectangle-line-inside", "rectangle", { fill: RED, stroke: BLUE, strokeWidth: 20, strokeAlign: "inside" }, { at: [[5, 100, BLUE], [15, 100, BLUE], [25, 100, RED]], area: 60000 });
add("rectangle-line-outside", "rectangle", { fill: RED, stroke: BLUE, strokeWidth: 20, strokeAlign: "outside" }, { at: [[-10, 100, BLUE], [5, 100, RED]] });
add("ellipse", "ellipse", { fill: RED }, { area: Math.PI * 150 * 100, at: [[5, 5, NONE], [150, 100, RED]] });
add("triangle", "polygon", { fill: RED, sides: 3 }, { area: ((3 * Math.sqrt(3)) / 4) * 15000 });
add("hexagon", "polygon", { fill: RED, sides: 6 }, { area: ((3 * Math.sqrt(3)) / 2) * 15000 });
add("hexagon-round", "polygon", { fill: RED, sides: 6, cornerRadius: 20 }, {});
add("star", "star", { fill: RED, points: 5, depth: 45 }, { area: 5 * 0.55 * Math.sin(Math.PI / 5) * 15000 });
// Of an older project: the line and the corners are stretched with the box, and the depth is where the inner corners are.
add("star-of-box", "star", { fill: RED, points: 5, depth: 30, ofBox: true }, { area: 5 * 0.3 * Math.sin(Math.PI / 5) * 15000 });
add("rectangle-of-box", "rectangle", { fill: RED, stroke: BLUE, strokeWidth: 51.2, strokeAlign: "outside", ofBox: true }, { at: [[-5, 100, NONE], [5, 100, BLUE], [25, 100, BLUE], [35, 100, RED], [150, 15, BLUE], [150, 25, RED]] });
add("morph-of-box", "rectangle", { fill: RED, morphTo: "star", morph: 0.5, ofBox: true }, { at: [[150, 3, RED], [75, 3, NONE], [225, 3, NONE]] });
// The line comes first and the head after it, in the time that the older editor takes for each of the two heads.
const drawnOn = (headStyle, drawProgress) => ({ stroke: RED, strokeWidth: 20, lineCap: "butt", headSize: 30, headStyle, drawProgress, ofBox: true });
add("arrow-of-box-filled", "arrow", drawnOn("triangle", 0.4), { at: [[185, 100, RED], [210, 100, NONE]] });
add("arrow-of-box-open", "arrow", drawnOn("open", 0.4), { at: [[230, 100, RED], [255, 100, NONE]] });
// Between the two sides the pen goes back to the tip: one is whole, the other has not begun.
add("arrow-of-box-pause", "arrow", drawnOn("open", 0.82), { at: [[208, 73, RED], [270, 108, NONE], [208, 127, NONE]] });
add("star-deep", "star", { fill: RED, points: 8, depth: 80, stroke: WHITE, strokeWidth: 4 }, {});
add("morph-half", "rectangle", { fill: RED, morphTo: "ellipse", morph: 0.5 }, { between: [Math.PI * 150 * 100 + 600, 60000 - 600] });
add("morph-whole", "rectangle", { fill: RED, morphTo: "ellipse", morph: 1 }, { area: Math.PI * 150 * 100 });
add("morph-star", "ellipse", { fill: RED, morphTo: "star", morph: 0.6 }, {});
add("gradient", "rectangle", { fill: "linear-gradient(90deg, #ff0000 0%, #0000ff 100%)" }, { at: [[4, 100, [255, 0, 0, 255]], [296, 100, [0, 0, 255, 255]]] });
// Seen 6,000 by 4,000: the gradient reaches from side to side, and no canvas is larger than a picture gets.
add("gradient-large", "rectangle", { fill: "linear-gradient(90deg, #ff0000 0%, #ff0000 100px, #0000ff 5900px, #0000ff 100%)" }, { look: 20, at: [[3, 100, [255, 0, 0, 255]], [150, 100, [128, 0, 128, 255]], [297, 100, [0, 0, 255, 255]]] });
// A stop so near the edge that its place on the smaller canvas is 6.8e-7: written out, or the gradient cannot be read.
add("gradient-tiny-stop", "rectangle", { fill: "linear-gradient(90deg, #ff0000 0px, #0000ff 0.000001px)" }, { look: 20, at: [[3, 100, [0, 0, 255, 255]], [297, 100, [0, 0, 255, 255]]] });
add("line", "line", { stroke: WHITE, strokeWidth: 10 }, { height: 20, at: [[150, 10, WHITE], [150, 18, NONE]] });
add("line-half", "line", { stroke: WHITE, strokeWidth: 10, drawProgress: 0.5 }, { height: 20, at: [[75, 10, WHITE], [225, 10, NONE]] });
add("line-dashes", "line", { stroke: WHITE, strokeWidth: 10, dash: 20, lineCap: "butt" }, { height: 20, at: [[10, 10, WHITE], [30, 10, NONE], [50, 10, WHITE]] });
add("arrow", "arrow", { stroke: WHITE, strokeWidth: 8 }, { height: 60, at: [[150, 30, WHITE], [300 - 48 * Math.cos((28 * Math.PI) / 180) + 4, 30 - 48 * Math.sin((28 * Math.PI) / 180) + 2, WHITE]] });
// One that nobody gave a width, as older projects have them: it grows with its box.
add("arrow-of-box", "arrow", { stroke: WHITE, strokeWidth: 4, ofBox: true }, { width: 1024, height: 1024, at: [[512, 512, WHITE], [512, 515, WHITE], [512, 518, NONE], [12, 512, NONE], [30, 512, WHITE]] });
add("line-of-box-dashes", "line", { stroke: WHITE, strokeWidth: 4, dash: 20, lineCap: "butt", ofBox: true }, { width: 1024, height: 1024, at: [[40, 512, WHITE], [80, 512, NONE], [120, 512, WHITE]] });
add("arrow-filled", "arrow", { stroke: WHITE, strokeWidth: 8, headStyle: "filled", headSize: 30 }, { height: 60, at: [[270, 30, WHITE], [280, 24, WHITE]] });
add("arrow-half", "arrow", { stroke: WHITE, strokeWidth: 8, drawProgress: 0.5 }, { height: 60, at: [[140, 30, WHITE], [225, 30, NONE]] });
add("path-box", "path", { stroke: WHITE, strokeWidth: 8, d: "M 0 0 L 100 0 L 100 100", viewBox: "0 0 100 100" }, { width: 200, at: [[100, 0, WHITE], [200, 100, WHITE], [4, 100, NONE]] });
add("path-curve", "path", { stroke: WHITE, strokeWidth: 6, d: "M 10 10 C 40 0 60 40 90 10 S 150 0 170 30 Q 190 60 210 30 T 250 30" }, {});
add("path-arc", "path", { stroke: WHITE, strokeWidth: 6, d: "M 10 50 A 40 40 0 1 1 90 50 a 20 20 0 0 0 -40 0 z m 100 0 h 30 v -30 l -30 30" }, {});
add("path-usual", "path", { stroke: WHITE, strokeWidth: 6 }, { at: [[150, 100, WHITE]] });
add("icon", "icon", { color: "#00ff00ff", iconName: "square", svg: '<svg viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" fill="currentColor"/></svg>' }, { waits: true, at: [[150, 100, [0, 255, 0, 255]], [20, 100, NONE]] });
add("grown", "ellipse", { fill: RED }, { look: 2, pixels: 2 });
add("small", "ellipse", { fill: RED }, { scale: 0.5, pixels: 0.5 });
// Seen 600 by 60 and 1,200 by 60: a line stays as thick as it says on every side, and corners stay round.
add("wide-box", "rectangle", { fill: "transparent", stroke: BLUE, strokeWidth: 20 }, { width: 300, height: 300, look: [2, 0.2], at: [[-4, 150, BLUE], [4, 150, BLUE], [7, 150, NONE], [150, 40, BLUE], [150, -40, BLUE], [150, 65, NONE], [150, 150, NONE]] });
add("wide-round", "rectangle", { fill: RED, cornerRadius: 50 }, { width: 300, height: 300, look: [2, 0.2], at: [[3, 15, NONE], [16, 15, RED], [16, 285, RED], [1, 150, RED]] });
add("wide-arrow", "arrow", { stroke: WHITE, strokeWidth: 20 }, { width: 300, height: 300, look: [2, 0.2], at: [[150, 150, WHITE], [150, 190, WHITE], [150, 210, NONE], [272, 0, WHITE]] });
add("wide-path", "path", { stroke: WHITE, strokeWidth: 20, d: "M 0 0 L 100 0 L 100 100", viewBox: "0 0 100 100" }, { width: 300, height: 300, look: [2, 0.2], at: [[150, 40, WHITE], [150, 65, NONE], [296, 150, WHITE], [293, 150, NONE]] });
add("no-size", "rectangle", { fill: RED }, { width: null, height: null, area: 40000 });
