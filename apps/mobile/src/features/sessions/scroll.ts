// Where opening a session lands: on its latest words, their top in sight, and following only if that's the end anyway.

export interface Landing {
  /** Follow the end (the latest words are in sight there). */
  follow: boolean;
  /** Otherwise, the offset that puts the latest words' top at the top. */
  y: number;
}

/** A little room above the words, so their top isn't flush with the edge. */
const margin = 12;

export function scrollPlan({ content, height, lastWords }: { content: number; height: number; lastWords: number | null }): Landing {
  const end = Math.max(0, content - height);
  if (lastWords === null || lastWords - margin >= end) return { follow: true, y: end };
  return { follow: false, y: Math.max(0, lastWords - margin) };
}
