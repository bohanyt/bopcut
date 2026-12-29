// The way of a slider, from the number to its place and back.

/** Where on its slider a number stands, and which number stands at a place: `byFactor`, every so far is so many times as much. */
export const slid = (byFactor) => (byFactor ? { place: (value) => Math.log(Math.max(value, 1e-6)), value: Math.exp } : { place: Number, value: Number });
/** The step of a slider at a number: one that goes by factors goes further where the numbers are large. */
export const stepAt = (value, step, byFactor) => (byFactor ? step * Math.max(1, 10 ** Math.floor(Math.log10(Math.max(Math.abs(value), 1e-6) * (1 + 1e-9)))) : step);
