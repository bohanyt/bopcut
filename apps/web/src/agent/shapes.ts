/** The frames an agent names instead of giving a width and height. */
export const SHAPES = { tall: { width: 1080, height: 1920 }, wide: { width: 1920, height: 1080 }, square: { width: 1080, height: 1080 } } as const;
export type Shape = keyof typeof SHAPES;
