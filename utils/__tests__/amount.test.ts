import { addToListLabel, amountText, fewer, MAX_AMOUNT, more } from '../amount';

it('shows an amount with its unit, or that there is none', () => {
  expect(amountText(4, 'L')).toBe('4 L');
  expect(amountText(4, ' ')).toBe('4');
  expect(amountText(undefined, 'L')).toBe('No amount');
});

it('goes down to no amount, and starts again at 1', () => {
  expect(fewer(3)).toBe(2);
  expect(fewer(1)).toBeUndefined();
  expect(fewer(undefined)).toBeUndefined();
  expect(more(undefined)).toBe(1);
  expect(more(2)).toBe(3);
});

it('stops at the largest amount the item form takes', () => {
  expect(MAX_AMOUNT).toBe(9999);
  expect(more(MAX_AMOUNT)).toBe(MAX_AMOUNT);
});

it("says what the stock check's No button adds", () => {
  expect(addToListLabel(4, '')).toBe('No, add 4 to my list');
  expect(addToListLabel(2, 'cartons')).toBe('No, add 2 cartons to my list');
  expect(addToListLabel(undefined, 'L')).toBe('No, add it to my list');
});
