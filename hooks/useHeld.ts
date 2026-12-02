import { useState } from 'react';

/**
 * `value`, or the value it had when `hold()` was called, until `release()`.
 *
 * Forms hold their lists of choices while they close. Saving reorders those
 * lists (the place you just used moves to the front), and moving a view on a
 * screen that is closing makes Android stop the app (see useCloseForm).
 */
export function useHeld<T>(value: T) {
  const [held, setHeld] = useState<{ value: T } | null>(null);
  return {
    value: held ? held.value : value,
    hold: () => setHeld({ value }),
    release: () => setHeld(null),
  };
}
