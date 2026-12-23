// The lengths we must go to - to express oneself earnestly

type Capitalise<A extends string> = Capitalize<A>;

const OU = "O" as const;
export const COLOUR = `COL${OU}R` as const;
export const colour = COLOUR.toLowerCase() as Lowercase<typeof COLOUR>;
export const Colour: Capitalise<typeof colour> = (COLOUR[0] + colour.slice(1)) as Capitalise<
  typeof colour
>;
