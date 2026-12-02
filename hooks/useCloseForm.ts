import { router } from 'expo-router';
import { useRef } from 'react';
import { Keyboard } from 'react-native';
import { useStock } from '@/state/StockContext';

// The longest a form waits for its changes to be written before closing anyway.
export const SAVE_WAIT_MS = 1500;

/** Resolves two frames from now, when Android has drawn the latest changes. */
function afterNextFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/**
 * Closes a form, but only once what it changed is written on the phone, so
 * nothing is lost if the app stops while the screen closes. Only the first
 * call counts: taps while the form is closing do nothing.
 *
 * It also waits until Android has drawn those changes. As soon as a screen is
 * removed, react-native-screens starts its closing animation, even while
 * changes from just before are still waiting to be drawn. If one of those
 * moves a view on the closing screen, Android stops the app with "The
 * specified child already has a parent".
 */
export function useCloseForm() {
  const { flushSaves } = useStock();
  const closingRef = useRef(false);

  async function close() {
    if (closingRef.current) return;
    closingRef.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      flushSaves(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SAVE_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    await afterNextFrames();
    Keyboard.dismiss();
    router.back();
  }

  return { close, isClosing: () => closingRef.current };
}
