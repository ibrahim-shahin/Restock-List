import { MAX_QUANTITY_DIGITS } from './quantity';

// How many to buy is a whole number from 1 up, as typed in the item form,
// or no amount at all.
export const MAX_AMOUNT = 10 ** MAX_QUANTITY_DIGITS - 1;

/** "4 L", "4", or "No amount". */
export function amountText(amount: number | undefined, unit: string): string {
  if (amount === undefined) return 'No amount';
  const cleanUnit = unit.trim();
  return cleanUnit ? `${amount} ${cleanUnit}` : String(amount);
}

/** One fewer; from 1 it goes to no amount. */
export function fewer(amount: number | undefined): number | undefined {
  return amount === undefined || amount <= 1 ? undefined : amount - 1;
}

/** One more; with no amount it starts at 1. */
export function more(amount: number | undefined): number {
  if (amount === undefined) return 1;
  return amount < MAX_AMOUNT ? amount + 1 : amount;
}

/** What the stock check's No button says. */
export function addToListLabel(amount: number | undefined, unit: string): string {
  return amount === undefined ? 'No, add it to my list' : `No, add ${amountText(amount, unit)} to my list`;
}
