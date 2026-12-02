import { router } from 'expo-router';
import { useRef } from 'react';
import { Keyboard } from 'react-native';
import { useStock } from '@/state/StockContext';

// The longest a form waits for its changes to be written before closing anyway.
export const SAVE_WAIT_MS = 1500;

/**
 * Closes a form, but only once what it changed is written on the phone, so
 * nothing is lost if the app stops while the screen closes. Only the first
 * call counts: taps while the form is closing do nothing.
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
    Keyboard.dismiss();
    router.back();
  }

  return { close, isClosing: () => closingRef.current };
}
