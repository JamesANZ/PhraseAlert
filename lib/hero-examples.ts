/**
 * @title Hero typewriter examples
 * @notice Desktop can rotate longer phrases; mobile only keeps ones that fit the input.
 */

export const DESKTOP_HERO_EXAMPLES = [
  "Notify me when mortgage rates drop below 5%…",
  "Tell me if this product goes on sale…",
  "Let me know when my favorite artist announces a tour…",
  "Tell me if Australian partner visa fees increase…",
  "Notify me when a direct Sydney to Ulaanbaatar flight is announced…",
  "Tell me when Raspberry Pi 6 is officially released…",
  "Notify me if https://www.unsw.edu.au announces a new AI course…",
];

/** @dev Short enough for a stacked mobile input (~320–430px). */
export const MOBILE_HERO_EXAMPLES = [
  "Tell me if this goes on sale…",
  "Notify me when rates hit 5%…",
  "Tell me when they go on tour…",
  "Tell me if visa fees increase…",
  "Tell me when Pi 6 is released…",
  "Tell me if Bitcoin hits $100k…",
  "https://unsw.edu.au/ai opens…",
];

/**
 * @notice Keep phrases whose measured width fits; if none do, keep the shortest.
 */
export function heroExamplesThatFit(
  candidates: string[],
  maxWidth: number,
  measure: (text: string) => number,
): string[] {
  if (candidates.length === 0) return [];
  const fitting = candidates.filter((text) => measure(text) <= maxWidth);
  if (fitting.length > 0) return fitting;
  return [
    candidates.reduce((shortest, text) =>
      text.length <= shortest.length ? text : shortest,
    ),
  ];
}
