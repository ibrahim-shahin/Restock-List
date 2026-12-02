import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import React from 'react';
import { Keyboard } from 'react-native';
import ItemFormScreen from '@/app/item-form';

const mockSaveItem = jest.fn((_draft: unknown, _id?: string) => 'saved');
// Resolves when the stock is written; tests can hold it back.
const mockFlushSaves = jest.fn(() => Promise.resolve());
const mockRecent = { locations: ['Fridge'], stores: ['Supermarket'] };

jest.mock('@/state/StockContext', () => ({
  useStock: () => ({
    items: [],
    recentLocations: mockRecent.locations,
    recentStores: mockRecent.stores,
    isLoading: false,
    saveItem: mockSaveItem,
    deleteItem: jest.fn(),
    flushSaves: mockFlushSaves,
  }),
}));
const mockPrices = {
  current: { showPrices: false, currency: '' } as { showPrices: boolean; currency: string; priceDecimals?: 2 | 3 },
};
jest.mock('@/state/Settings', () => ({
  useSettings: () => ({ settings: mockPrices.current }),
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn() },
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  NotificationFeedbackType: { Success: 'success' },
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

async function fillInMilk() {
  await fireEvent.changeText(screen.getByTestId('item-name-input'), 'Milk');
  await fireEvent.changeText(screen.getByTestId('minimum-quantity-input'), '1');
  await fireEvent.changeText(screen.getByTestId('restock-quantity-input'), '2');
  await fireEvent.changeText(screen.getByTestId('item-location-input'), 'Fridge');
  await fireEvent.changeText(screen.getByTestId('item-store-input'), 'Supermarket');
  await fireEvent(screen.getByTestId('item-store-input'), 'submitEditing');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPrices.current = { showPrices: false, currency: '' };
  mockRecent.locations = ['Fridge'];
  mockRecent.stores = ['Supermarket'];
});

// A form closes a couple of frames after saving; let a test's close finish
// before the next test starts.
afterEach(async () => {
  for (let frame = 0; frame < 3; frame += 1) {
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  }
});

it('picks an icon from the name until you choose one', async () => {
  await render(<ItemFormScreen />);
  expect(screen.getByTestId('item-emoji-button')).toHaveTextContent('📦');

  await fillInMilk();
  expect(screen.getByTestId('item-emoji-button')).toHaveTextContent('🥛');

  await fireEvent.press(screen.getByTestId('save-item-button'));
  expect(mockSaveItem).toHaveBeenCalledWith(expect.not.objectContaining({ emoji: expect.anything() }), undefined);
});

it('saves the icon you choose', async () => {
  await render(<ItemFormScreen />);
  await fillInMilk();

  await fireEvent.press(screen.getByTestId('item-emoji-button'));
  await fireEvent.press(screen.getByTestId('emoji-choice-🧃'));

  expect(screen.queryByTestId('item-emoji-picker')).toBeNull();
  expect(screen.getByTestId('item-emoji-button')).toHaveTextContent('🧃');
  await fireEvent.press(screen.getByTestId('save-item-button'));
  expect(mockSaveItem).toHaveBeenCalledWith(expect.objectContaining({ name: 'Milk', emoji: '🧃' }), undefined);
});

it('saves an item without a minimum or how many to buy', async () => {
  await render(<ItemFormScreen />);
  await fillInMilk();
  await fireEvent.changeText(screen.getByTestId('minimum-quantity-input'), '');
  await fireEvent.changeText(screen.getByTestId('restock-quantity-input'), '');

  await fireEvent.press(screen.getByTestId('save-item-button'));

  const draft = mockSaveItem.mock.calls[0][0] as Record<string, unknown>;
  expect(draft).toMatchObject({ name: 'Milk', location: 'Fridge', storeTypes: ['Supermarket'] });
  expect(draft).not.toHaveProperty('minimumQuantity');
  expect(draft).not.toHaveProperty('restockQuantity');
});

it('saves a minimum of zero, but asks for at least one to buy', async () => {
  await render(<ItemFormScreen />);
  await fillInMilk();
  await fireEvent.changeText(screen.getByTestId('minimum-quantity-input'), '0');
  await fireEvent.changeText(screen.getByTestId('restock-quantity-input'), '0');

  await fireEvent.press(screen.getByTestId('save-item-button'));
  expect(screen.getByText('Enter how many to buy, 1 or more, or leave it empty.')).toBeTruthy();
  expect(mockSaveItem).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByTestId('restock-quantity-input'), '3');
  await fireEvent.press(screen.getByTestId('save-item-button'));
  expect(mockSaveItem).toHaveBeenCalledWith(
    expect.objectContaining({ minimumQuantity: 0, restockQuantity: 3 }),
    undefined,
  );
});

it('saves a note with the item', async () => {
  await render(<ItemFormScreen />);
  await fillInMilk();

  await fireEvent.changeText(screen.getByTestId('item-note-input'), '  Full fat, 2 L  ');
  await fireEvent.press(screen.getByTestId('save-item-button'));

  expect(mockSaveItem).toHaveBeenCalledWith(expect.objectContaining({ note: 'Full fat, 2 L' }), undefined);
});

it('goes back to picking from the name', async () => {
  await render(<ItemFormScreen />);
  await fillInMilk();
  await fireEvent.press(screen.getByTestId('item-emoji-button'));
  await fireEvent.press(screen.getByTestId('emoji-choice-🧃'));

  await fireEvent.press(screen.getByTestId('item-emoji-auto'));

  expect(screen.getByTestId('item-emoji-button')).toHaveTextContent('🥛');
});

it('asks for a price only when prices are turned on', async () => {
  await render(<ItemFormScreen />);
  expect(screen.queryByTestId('item-price-input')).toBeNull();
});

it('saves the price you enter', async () => {
  mockPrices.current = { showPrices: true, currency: 'JD' };
  await render(<ItemFormScreen />);
  await fillInMilk();
  expect(screen.getByText('PRICE EACH (OPTIONAL, JD)')).toBeTruthy();

  await fireEvent.changeText(screen.getByTestId('item-price-input'), '1,256');
  expect(screen.getByTestId('item-price-input').props.value).toBe('1.25');
  await fireEvent.press(screen.getByTestId('save-item-button'));

  expect(mockSaveItem).toHaveBeenCalledWith(expect.objectContaining({ price: 1.25 }), undefined);
});

it('takes three decimals for currencies like the dinar', async () => {
  mockPrices.current = { showPrices: true, currency: 'JD', priceDecimals: 3 };
  await render(<ItemFormScreen />);
  await fillInMilk();

  await fireEvent.changeText(screen.getByTestId('item-price-input'), '0,3756');
  expect(screen.getByTestId('item-price-input').props.value).toBe('0.375');
  await fireEvent.press(screen.getByTestId('save-item-button'));

  expect(mockSaveItem).toHaveBeenCalledWith(expect.objectContaining({ price: 0.375 }), undefined);
});

describe('closing', () => {
  it('closes only once the item is written on the phone, and only once', async () => {
    let written: () => void = () => undefined;
    mockFlushSaves.mockImplementationOnce(() => new Promise<void>((resolve) => (written = resolve)));
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await render(<ItemFormScreen />);
    await fillInMilk();

    await fireEvent.press(screen.getByTestId('save-item-button'));
    await fireEvent.press(screen.getByTestId('save-item-button'));
    await fireEvent.press(screen.getByTestId('close-item-form'));
    expect(mockSaveItem).toHaveBeenCalledTimes(1);
    expect(mockFlushSaves).toHaveBeenCalledTimes(1);
    // Nothing touches the keyboard or the screen until the save is done.
    expect(dismiss).not.toHaveBeenCalled();
    expect(router.back).not.toHaveBeenCalled();

    written();
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(dismiss).toHaveBeenCalledTimes(1);
    dismiss.mockRestore();
  });

  it('closes anyway when saving takes too long', async () => {
    jest.useFakeTimers();
    mockFlushSaves.mockImplementationOnce(() => new Promise<void>(() => undefined));
    await render(<ItemFormScreen />);
    await fillInMilk();

    await fireEvent.press(screen.getByTestId('save-item-button'));
    await act(async () => {
      jest.advanceTimersByTime(1400);
    });
    expect(router.back).not.toHaveBeenCalled();
    // 1.5 s, plus the two frames it waits for the screen to be drawn.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(150);
    });

    expect(router.back).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('waits until the save is drawn before it closes', async () => {
    const frames: (() => void)[] = [];
    const nextFrame = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(() => callback(0));
      return frames.length;
    });
    try {
      await render(<ItemFormScreen />);
      await fillInMilk();

      await fireEvent.press(screen.getByTestId('save-item-button'));
      await waitFor(() => expect(frames).toHaveLength(1));
      await act(async () => frames[0]());
      expect(frames).toHaveLength(2);
      expect(router.back).not.toHaveBeenCalled();

      await act(async () => frames[1]());
      expect(router.back).toHaveBeenCalledTimes(1);
    } finally {
      nextFrame.mockRestore();
    }
  });

  it('keeps the recent places and stores in their order while it closes', async () => {
    mockRecent.locations = ['Fridge', 'Pantry'];
    mockRecent.stores = ['Supermarket', 'Bakery'];
    // Like the real stock, saving puts the place and store you used first.
    mockSaveItem.mockImplementationOnce(() => {
      mockRecent.locations = ['Pantry', 'Fridge'];
      mockRecent.stores = ['Bakery', 'Supermarket'];
      return 'saved';
    });
    const chips = () =>
      screen.getAllByText(/^(Fridge|Pantry|Supermarket|Bakery)$/).map((chip) => chip.props.children);
    await render(<ItemFormScreen />);
    await fireEvent.changeText(screen.getByTestId('item-name-input'), 'Bread');
    await fireEvent.press(screen.getByText('Pantry'));
    await fireEvent.press(screen.getByText('Bakery'));
    const before = chips();
    expect(before).toEqual(['Fridge', 'Pantry', 'Bakery', 'Supermarket']);

    await fireEvent.press(screen.getByTestId('save-item-button'));
    // The stock changed, so the form draws again, as it does in the app.
    await screen.rerender(<ItemFormScreen />);

    expect(mockSaveItem).toHaveBeenCalledWith(
      expect.objectContaining({ location: 'Pantry', storeTypes: ['Bakery'] }),
      undefined,
    );
    expect(chips()).toEqual(before);
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  });

  it('shows the lists as they are again when the save is refused', async () => {
    mockRecent.locations = ['Fridge', 'Pantry'];
    mockSaveItem.mockImplementationOnce(() => {
      mockRecent.locations = ['Pantry', 'Fridge'];
      return null as never;
    });
    await render(<ItemFormScreen />);
    await fillInMilk();

    await fireEvent.press(screen.getByTestId('save-item-button'));

    expect(screen.getAllByText(/^(Fridge|Pantry)$/).map((chip) => chip.props.children)).toEqual([
      'Pantry',
      'Fridge',
    ]);
  });

  it('closes without saving from the close button', async () => {
    await render(<ItemFormScreen />);

    await fireEvent.press(screen.getByTestId('close-item-form'));

    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(mockSaveItem).not.toHaveBeenCalled();
  });

  it('stays open when the name is already taken', async () => {
    mockSaveItem.mockReturnValueOnce(null as never);
    await render(<ItemFormScreen />);
    await fillInMilk();

    await fireEvent.press(screen.getByTestId('save-item-button'));

    expect(screen.getByText('An item with this name is already in your stock. Try another name.')).toBeTruthy();
    expect(mockFlushSaves).not.toHaveBeenCalled();
    expect(router.back).not.toHaveBeenCalled();
  });
});
