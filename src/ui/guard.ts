/** Bedienelemente, die immer antippbar sein müssen. */
export const MUST_BE_TAPPABLE = ['gear', 'mic', 'txt', 'send'] as const;

/** Liefert die Ids, bei denen am Mittelpunkt etwas anderes als das Element selbst (oder ein Kind) getroffen wird. */
export function findBlocked(ids: readonly string[], hit: (id: string) => 'ok' | 'blocked' | 'absent'): string[] {
  return ids.filter((id) => hit(id) === 'blocked');
}
