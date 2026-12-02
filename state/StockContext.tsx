import { EMOJI_CHOICES } from '@/utils/emoji';
import { successFeedback, tapFeedback, warningFeedback } from '@/utils/haptics';
import { readPrice } from '@/utils/price';
import { getLocalItem, setLocalItem } from './localStore';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type StockItem = {
  id: string;
  name: string;
  // How many to keep at home. Without it, stock checks ask whether there's enough.
  minimumQuantity?: number;
  // How many to buy. Without it, the buy list shows just the item.
  restockQuantity?: number;
  unit: string;
  location: string;
  storeTypes: string[];
  createdAt: number;
  // Chosen in the item form; without it, one is picked from the name.
  emoji?: string;
  // Brand, size or flavour to look for, shown on the buy list.
  note?: string;
  // Price of one, for the buy list's estimated total (Settings > Prices).
  price?: number;
};

export type StockItemDraft = Omit<StockItem, 'id' | 'createdAt'>;

export type BuyListItem = StockItem & {
  entryId: string;
  shoppingStoreType: string;
  purchased: boolean;
  // Added by hand for one trip: not part of the stock or its checks.
  oneTime?: boolean;
};

export type OneTimeItemDraft = {
  name: string;
  quantity: number;
  unit: string;
  store: string;
  note?: string;
  price?: number;
};

export type SavedData = {
  items: StockItem[];
  shoppingList: BuyListItem[];
  recentLocations: string[];
  recentStores: string[];
};

type StockContextValue = SavedData & {
  isLoading: boolean;
  storageError: string | null;
  saveItem: (draft: StockItemDraft, id?: string) => string | null;
  deleteItem: (id: string) => void;
  // Replaces the store's buy list with these items. `amounts` has how many
  // to buy for items whose amount was changed during the check (undefined
  // for no amount); the others get their own amount.
  createBuyList: (
    itemIds: string[],
    storeType: string,
    amounts?: ReadonlyMap<string, number | undefined>,
  ) => void;
  // Changes how many to buy for one entry on the buy list; undefined leaves
  // it without an amount.
  setBuyListQuantity: (entryId: string, quantity: number | undefined) => void;
  // Puts one stock item on the buy list for a store it's sold at, without a
  // stock check. False when it is already there to buy, or isn't sold there.
  addToBuyList: (itemId: string, storeType: string) => boolean;
  // Returns null when added, otherwise a message saying what to fix.
  addOneTimeItem: (draft: OneTimeItemDraft) => string | null;
  // Returns a function that puts the entry back where it was, or null if it wasn't listed.
  removeFromBuyList: (entryId: string) => (() => void) | null;
  togglePurchased: (entryId: string) => void;
  clearPurchased: () => void;
  // Resolves once every change made so far is written on the phone (or the
  // write failed). Forms wait for it before closing.
  flushSaves: () => Promise<void>;
  // Set while the saved stock can't be loaded; saving stays off meanwhile.
  loadProblem: LoadProblem | null;
  // Set when some saved items couldn't be read and were left out.
  loadNotice: string | null;
  dismissLoadNotice: () => void;
  retryLoad: () => void;
  startFresh: () => Promise<void>;
  // How many copies of damaged saved data are kept on the device.
  savedCopyCount: number;
  // The unreadable saved text while it can't be opened, otherwise the kept copies.
  getRecoveryData: () => Promise<string | null>;
  deleteSavedCopies: () => Promise<void>;
  importBackup: (data: unknown) => {
    importedCount: number;
    skippedCount: number;
    shoppingListAddedCount: number;
  };
};

// Where the stock is saved. The name dates from an earlier version of the app.
const STORAGE_KEY = 'home-stock:guest:v1';
// Copies of saved stock that couldn't be fully read, kept before it is replaced.
// New copies are added, never written over; only the newest few are kept.
const SAVED_COPIES_KEY = 'home-stock:original-copies:v1';
const MAX_SAVED_COPIES = 5;

type SavedCopy = { savedAt: number; text: string };

async function readSavedCopies(): Promise<SavedCopy[]> {
  const saved = await getLocalItem(SAVED_COPIES_KEY);
  if (!saved) return [];
  try {
    const value: unknown = JSON.parse(saved);
    return Array.isArray(value)
      ? value.filter(
          (copy): copy is SavedCopy =>
            typeof copy?.text === 'string' && typeof copy?.savedAt === 'number',
        )
      : [];
  } catch {
    return [];
  }
}

/** Adds a copy unless the same text is already kept; returns how many are kept. */
async function keepSavedCopy(text: string): Promise<number> {
  const copies = await readSavedCopies();
  if (copies.some((copy) => copy.text === text)) return copies.length;
  const next = [...copies, { savedAt: Date.now(), text }].slice(-MAX_SAVED_COPIES);
  await setLocalItem(SAVED_COPIES_KEY, JSON.stringify(next));
  return next.length;
}

export type LoadProblem = 'read-failed' | 'unreadable';

const LOAD_ERRORS: Record<LoadProblem, string> = {
  'read-failed':
    "Your saved stock could not be read, so changes won't be saved. Open Backup to try again.",
  unreadable:
    "Your saved stock could not be opened, so changes won't be saved. Open Backup to recover it.",
};

const IMPORT_BLOCKED: Record<LoadProblem, string> = {
  'read-failed':
    'Your saved stock could not be read. Tap Try again first, then import your backup.',
  unreadable:
    'Your saved stock could not be opened. Choose Start fresh first, then import your backup.',
};
const StockContext = createContext<StockContextValue | null>(null);
const MAX_RECENT_PLACES = 10;
const EMPTY_SAVED_DATA: SavedData = {
  items: [],
  shoppingList: [],
  recentLocations: [],
  recentStores: [],
};

function itemIdFromName(name: string): string {
  return name.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
}

function assignUniqueItemId(name: string, usedIds: Set<string>): string {
  const baseId = itemIdFromName(name);
  let id = baseId;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${baseId}~${suffix}`;
    suffix += 1;
  }
  usedIds.add(id);
  return id;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('An item in the saved data is not valid.');
  }
  return value as Record<string, unknown>;
}

// Trimmed, non-empty strings with duplicates removed, ignoring case.
function uniqueNames(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  return values
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter((value) => {
      const key = value.toLocaleLowerCase();
      if (!value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function uniquePlaces(values: unknown): string[] {
  return uniqueNames(values).slice(0, MAX_RECENT_PLACES);
}

// The trimmed value, spelled the way `known` already spells it when one of
// them matches without regard to case.
function matchSpelling(value: string, known: string[]): string {
  const trimmed = value.trim();
  const key = trimmed.toLocaleLowerCase();
  return known.find((candidate) => candidate.toLocaleLowerCase() === key) ?? trimmed;
}

function rememberPlace(place: string, recent: string[]): string[] {
  const cleanPlace = place.trim();
  if (!cleanPlace) return recent;
  return uniquePlaces([cleanPlace, ...recent]);
}

function readStoreTypes(record: Record<string, unknown>): string[] {
  const values = Array.isArray(record.storeTypes)
    ? record.storeTypes
    : typeof record.storeType === 'string'
      ? [record.storeType]
      : [];
  return uniqueNames(values);
}

// Only the emoji the item form offers, so a stray word can't become an icon.
function readEmoji(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const emoji = value.trim();
  return EMOJI_CHOICES.includes(emoji) ? emoji : undefined;
}

export const MAX_NOTE_LENGTH = 200;

/** A whole number of at least `smallest`, or undefined: amounts are optional. */
export function readCount(value: unknown, smallest: number): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= smallest ? value : undefined;
}

// The entry with this amount to buy, or without one when it isn't 1 or more.
function withAmount<T extends { restockQuantity?: number }>(entry: T, amount: unknown): T {
  const { restockQuantity: _previous, ...rest } = entry;
  const restockQuantity = readCount(amount, 1);
  return (restockQuantity === undefined ? rest : { ...rest, restockQuantity }) as T;
}

// The optional amounts, left out when they aren't set.
function countFields(minimum: unknown, restock: unknown) {
  const minimumQuantity = readCount(minimum, 0);
  const restockQuantity = readCount(restock, 1);
  return {
    ...(minimumQuantity !== undefined ? { minimumQuantity } : {}),
    ...(restockQuantity !== undefined ? { restockQuantity } : {}),
  };
}

function readNote(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const note = value.trim().slice(0, MAX_NOTE_LENGTH);
  return note || undefined;
}

function normalizeStockItem(
  value: unknown,
  imported = false,
  legacyCreatedAt = 0,
  idOverride?: string,
): StockItem {
  const record = asRecord(value);
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const location = typeof record.location === 'string' ? record.location.trim() : '';
  const storeTypes = readStoreTypes(record);

  if (!name || !location || storeTypes.length === 0) {
    throw new Error(`“${name || 'An item'}” is missing valid stock details.`);
  }

  return {
    id: idOverride ?? itemIdFromName(name),
    name,
    // Amounts that are missing or not whole numbers are left unset.
    ...countFields(record.minimumQuantity, record.restockQuantity),
    unit: typeof record.unit === 'string' ? record.unit : '',
    location,
    storeTypes,
    createdAt:
      typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
        ? record.createdAt
        : imported
          ? Date.now()
          : legacyCreatedAt,
    ...(readEmoji(record.emoji) ? { emoji: readEmoji(record.emoji) } : {}),
    ...(readNote(record.note) ? { note: readNote(record.note) } : {}),
    ...(readPrice(record.price) !== undefined ? { price: readPrice(record.price) } : {}),
  };
}

// An edited item's buy-list entries, updated to match it. An entry goes when
// the item is no longer sold at that store. An amount changed on the buy
// list stays; otherwise the entry takes the item's new amount.
function relistEntries(list: BuyListItem[], previous: StockItem, item: StockItem): BuyListItem[] {
  const entries = new Map<string, BuyListItem>();
  for (const entry of list) {
    if (entry.oneTime || entry.id !== previous.id) {
      entries.set(entry.entryId, entry);
      continue;
    }
    const store = item.storeTypes.find(
      (candidate) => candidate.toLocaleLowerCase() === entry.shoppingStoreType.toLocaleLowerCase(),
    );
    if (!store) continue;
    const entryId = JSON.stringify([item.id, store]);
    const amount =
      entry.restockQuantity !== previous.restockQuantity ? entry.restockQuantity : item.restockQuantity;
    entries.set(
      entryId,
      withAmount({ ...item, entryId, shoppingStoreType: store, purchased: entry.purchased }, amount),
    );
  }
  return [...entries.values()];
}

// Can't clash with stock item ids, which are names without spaces.
function oneTimeEntryId(): string {
  return `once-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeOneTimeEntry(value: unknown): BuyListItem {
  const record = asRecord(value);
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const store =
    typeof record.shoppingStoreType === 'string' ? record.shoppingStoreType.trim() : '';
  if (!name || !store) {
    throw new Error(`“${name || 'A one-time item'}” is missing valid details.`);
  }
  const id =
    typeof record.id === 'string' && record.id.startsWith('once-') ? record.id : oneTimeEntryId();
  return {
    id,
    name,
    minimumQuantity: 0,
    // Changed on the buy list, it can also have no amount.
    ...countFields(undefined, record.restockQuantity),
    unit: typeof record.unit === 'string' ? record.unit.trim() : '',
    location: '',
    storeTypes: [store],
    createdAt:
      typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
        ? record.createdAt
        : Date.now(),
    entryId: JSON.stringify([id, store]),
    shoppingStoreType: store,
    purchased: record.purchased === true,
    oneTime: true,
    ...(readNote(record.note) ? { note: readNote(record.note) } : {}),
    ...(readPrice(record.price) !== undefined ? { price: readPrice(record.price) } : {}),
  };
}

// Without onInvalid, any invalid record throws. With it, invalid records are
// reported and left out, so the rest of the saved stock still loads.
function normalizeSavedData(
  value: unknown,
  imported = false,
  onInvalid?: () => void,
): SavedData {
  const record = asRecord(value);
  if (!Array.isArray(record.items) || !Array.isArray(record.shoppingList)) {
    throw new Error('Your saved stock has an unexpected format.');
  }

  const usedItemIds = new Set<string>();
  const itemIdBySourceId = new Map<string, string>();
  const skipInvalid = (error: unknown) => {
    if (!onInvalid) throw error;
    onInvalid();
  };
  const items: StockItem[] = [];
  record.items.forEach((value, index) => {
    let item: StockItem;
    try {
      item = normalizeStockItem(value, imported, index);
    } catch (error) {
      skipInvalid(error);
      return;
    }
    const id = assignUniqueItemId(item.name, usedItemIds);
    const sourceId = asRecord(value).id;
    if (typeof sourceId === 'string' && !itemIdBySourceId.has(sourceId)) {
      itemIdBySourceId.set(sourceId, id);
    }
    items.push({ ...item, id });
  });
  const shoppingListByEntryId = new Map<string, BuyListItem>();
  record.shoppingList.forEach((value) => {
    try {
      addBuyListEntry(value);
    } catch (error) {
      skipInvalid(error);
    }
  });
  function addBuyListEntry(value: unknown) {
    const itemRecord = asRecord(value);
    if (itemRecord.oneTime === true) {
      const entry = normalizeOneTimeEntry(value);
      shoppingListByEntryId.set(entry.entryId, entry);
      return;
    }
    const sourceId =
      typeof itemRecord.id === 'string' ? itemRecord.id : '';
    const item = normalizeStockItem(
      value,
      imported,
      0,
      itemIdBySourceId.get(sourceId),
    );
    const shoppingStoreType =
      typeof itemRecord.shoppingStoreType === 'string'
        ? itemRecord.shoppingStoreType
        : typeof itemRecord.storeType === 'string'
          ? itemRecord.storeType
          : item.storeTypes[0];
    if (!shoppingStoreType) {
      throw new Error('A saved buy-list item is missing its store.');
    }
    const entryId = JSON.stringify([item.id, shoppingStoreType]);
    shoppingListByEntryId.set(entryId, {
      ...item,
      entryId,
      shoppingStoreType,
      purchased: itemRecord.purchased === true,
    });
  }
  const shoppingList = [...shoppingListByEntryId.values()];

  const recentLocations = uniquePlaces(record.recentLocations);
  const recentStores = uniquePlaces(record.recentStores);
  const newestFirst = [...items].sort((a, b) => b.createdAt - a.createdAt);
  return {
    items,
    shoppingList,
    recentLocations:
      recentLocations.length > 0
        ? recentLocations
        : uniquePlaces(newestFirst.map((item) => item.location)),
    recentStores:
      recentStores.length > 0
        ? recentStores
        : uniquePlaces(newestFirst.flatMap((item) => item.storeTypes)),
  };
}

export function StockProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<StockItem[]>([]);
  const [shoppingList, setShoppingList] = useState<BuyListItem[]>([]);
  const [recentLocations, setRecentLocations] = useState<string[]>([]);
  const [recentStores, setRecentStores] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [loadProblem, setLoadProblem] = useState<LoadProblem | null>(null);
  const [loadNotice, setLoadNotice] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [savedCopyCount, setSavedCopyCount] = useState(0);
  // The saved text when it couldn't be read at all, kept until it is set aside.
  const unreadableTextRef = useRef<string | null>(null);
  const [canPersist, setCanPersist] = useState(false);
  const currentDataRef = useRef(EMPTY_SAVED_DATA);
  const lastPersistedJsonRef = useRef('');
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());

  const savedData = useMemo(
    () => ({ items, shoppingList, recentLocations, recentStores }),
    [items, shoppingList, recentLocations, recentStores],
  );
  useLayoutEffect(() => {
    currentDataRef.current = savedData;
  }, [savedData]);

  const applySavedData = useCallback((data: SavedData) => {
    setItems(data.items);
    setShoppingList(data.shoppingList);
    setRecentLocations(data.recentLocations);
    setRecentStores(data.recentStores);
  }, []);

  const writeSnapshot = useCallback((data: SavedData) => {
    const payload = JSON.stringify(data);
    const write = writeQueueRef.current
      .catch(() => undefined)
      .then(() => setLocalItem(STORAGE_KEY, payload));
    writeQueueRef.current = write;
    return write;
  }, []);

  useEffect(() => {
    let isMounted = true;

    // Saving stays off for both problems, so the saved copy is never overwritten.
    function stopWith(problem: LoadProblem) {
      if (!isMounted) return;
      setLoadProblem(problem);
      setIsLoading(false);
    }

    async function load() {
      readSavedCopies()
        .then((copies) => {
          if (isMounted) setSavedCopyCount(copies.length);
        })
        .catch(() => undefined);

      let saved: string | null;
      try {
        saved = await getLocalItem(STORAGE_KEY);
      } catch {
        stopWith('read-failed');
        return;
      }

      let local = EMPTY_SAVED_DATA;
      let skipped = 0;
      if (saved) {
        try {
          local = normalizeSavedData(JSON.parse(saved), false, () => {
            skipped += 1;
          });
        } catch {
          unreadableTextRef.current = saved;
          stopWith('unreadable');
          return;
        }
      }

      if (saved && skipped > 0) {
        // Keep the original before the readable part replaces it. If that
        // fails, change nothing and offer Try again: the stock is still there.
        let copyCount: number;
        try {
          copyCount = await keepSavedCopy(saved);
        } catch {
          stopWith('read-failed');
          return;
        }
        if (isMounted) setSavedCopyCount(copyCount);
      }
      if (!isMounted) return;

      if (skipped > 0) {
        setLoadNotice(
          `${skipped} saved ${skipped === 1 ? "item couldn't be read and was" : "items couldn't be read and were"} left out. A copy of the original data was kept on this phone.`,
        );
      }
      lastPersistedJsonRef.current = JSON.stringify(local);
      applySavedData(local);
      await writeSnapshot(local).catch(() => {
        setStorageError(
          'Your stock could not be saved on this device. Please try again.',
        );
      });
      if (isMounted) {
        setCanPersist(true);
        setIsLoading(false);
      }
    }

    void load();

    return () => {
      isMounted = false;
    };
  }, [applySavedData, loadAttempt, writeSnapshot]);

  const retryLoad = useCallback(() => {
    setLoadProblem(null);
    setIsLoading(true);
    setLoadAttempt((attempt) => attempt + 1);
  }, []);

  const startFresh = useCallback(async () => {
    // Set the unreadable text aside first; if that fails, nothing changes.
    const unreadable = unreadableTextRef.current;
    if (unreadable !== null) setSavedCopyCount(await keepSavedCopy(unreadable));
    unreadableTextRef.current = null;
    setLoadProblem(null);
    // Saving turns on, so the persist effect replaces the unreadable copy.
    setCanPersist(true);
  }, []);

  const getRecoveryData = useCallback(async () => {
    if (unreadableTextRef.current !== null) return unreadableTextRef.current;
    const copies = await readSavedCopies();
    return copies.length > 0 ? JSON.stringify(copies, null, 2) : null;
  }, []);

  const deleteSavedCopies = useCallback(async () => {
    await setLocalItem(SAVED_COPIES_KEY, '[]');
    setSavedCopyCount(0);
  }, []);

  const dismissLoadNotice = useCallback(() => setLoadNotice(null), []);

  // Writes the data unless that exact data was written already.
  const persist = useCallback(
    (data: SavedData) => {
      const dataJson = JSON.stringify(data);
      if (dataJson === lastPersistedJsonRef.current) return;

      lastPersistedJsonRef.current = dataJson;
      writeSnapshot(data)
        .then(() => setStorageError(null))
        .catch(() => {
          // Forget the failed snapshot so the next change retries the save.
          if (lastPersistedJsonRef.current === dataJson) {
            lastPersistedJsonRef.current = '';
          }
          setStorageError(
            'Your changes could not be saved on this device. Please try again.',
          );
        });
    },
    [writeSnapshot],
  );

  // Saving stays off while loading, and while the saved stock can't be read.
  const canPersistNowRef = useRef(false);
  useLayoutEffect(() => {
    canPersistNowRef.current = !isLoading && canPersist;
  }, [canPersist, isLoading]);

  useEffect(() => {
    if (isLoading || !canPersist) return;
    persist(savedData);
  }, [canPersist, isLoading, persist, savedData]);

  // Shows the next data and starts writing it in the same moment, before the
  // screen updates. A screen that closes next, or the app stopping, can't
  // lose it. The effect above then finds it written already.
  const commit = useCallback(
    (next: SavedData) => {
      currentDataRef.current = next;
      setItems(next.items);
      setShoppingList(next.shoppingList);
      setRecentLocations(next.recentLocations);
      setRecentStores(next.recentStores);
      if (canPersistNowRef.current) persist(next);
    },
    [persist],
  );

  const flushSaves = useCallback(
    () => writeQueueRef.current.then(() => undefined, () => undefined),
    [],
  );

  const saveItem = useCallback((draft: StockItemDraft, id?: string) => {
    const current = currentDataRef.current;
    const name = draft.name.trim();
    const existingItem = id
      ? current.items.find((item) => item.id === id)
      : undefined;
    const baseItemId = itemIdFromName(name);
    const keepingExistingName =
      existingItem !== undefined &&
      itemIdFromName(existingItem.name) === baseItemId;
    const duplicate = current.items.some(
      (item) =>
        item.id !== existingItem?.id &&
        itemIdFromName(item.name) === baseItemId,
    );
    if (!baseItemId || (duplicate && !keepingExistingName)) return null;
    const itemId = keepingExistingName
      ? existingItem.id
      : assignUniqueItemId(
          name,
          new Set(
            current.items
              .filter((item) => item.id !== existingItem?.id)
              .map((item) => item.id),
          ),
        );

    // Reuse the spelling other items already use, so "fridge" and "Fridge"
    // count as the same place in stock checks and buy lists.
    const otherItems = current.items.filter(
      (item) => item.id !== existingItem?.id,
    );
    const location = matchSpelling(
      draft.location,
      otherItems.map((item) => item.location),
    );
    const storeTypes = uniqueNames(
      draft.storeTypes.map((store) =>
        matchSpelling(store, otherItems.flatMap((item) => item.storeTypes)),
      ),
    );
    const {
      emoji: draftEmoji,
      note: draftNote,
      price: draftPrice,
      minimumQuantity: draftMinimum,
      restockQuantity: draftRestock,
      ...details
    } = draft;
    const emoji = readEmoji(draftEmoji);
    const note = readNote(draftNote);
    const price = readPrice(draftPrice);
    const savedItem: StockItem = {
      ...details,
      ...countFields(draftMinimum, draftRestock),
      ...(emoji ? { emoji } : {}),
      ...(note ? { note } : {}),
      ...(price !== undefined ? { price } : {}),
      name,
      location,
      storeTypes,
      id: itemId,
      createdAt: existingItem?.createdAt ?? Date.now(),
    };
    commit({
      items: existingItem
        ? current.items.map((item) => (item.id === existingItem.id ? savedItem : item))
        : [...current.items, savedItem],
      shoppingList: existingItem
        ? relistEntries(current.shoppingList, existingItem, savedItem)
        : current.shoppingList,
      recentLocations: rememberPlace(location, current.recentLocations),
      recentStores: storeTypes.reduce(
        (next, store) => rememberPlace(store, next),
        current.recentStores,
      ),
    });
    tapFeedback();
    return itemId;
  }, [commit]);

  const deleteItem = useCallback((id: string) => {
    const current = currentDataRef.current;
    commit({
      ...current,
      items: current.items.filter((item) => item.id !== id),
      shoppingList: current.shoppingList.filter((entry) => entry.oneTime || entry.id !== id),
    });
    warningFeedback();
  }, [commit]);

  const createBuyList = useCallback(
    (itemIds: string[], storeType: string, amounts?: ReadonlyMap<string, number | undefined>) => {
      const current = currentDataRef.current;
      const byId = new Map(current.items.map((item) => [item.id, item]));
      const replacementItems = itemIds.flatMap((id) => {
        const item = byId.get(id);
        if (!item || !item.storeTypes.includes(storeType)) return [];
        // An amount changed during the check wins over the item's own.
        const amount = amounts?.has(id) ? amounts.get(id) : item.restockQuantity;
        return [
          withAmount(
            {
              ...item,
              entryId: JSON.stringify([item.id, storeType]),
              shoppingStoreType: storeType,
              purchased: false,
            },
            amount,
          ),
        ];
      });
      commit({
        ...current,
        shoppingList: [
          ...current.shoppingList.filter((item) => item.shoppingStoreType !== storeType),
          ...replacementItems,
          // One-time items stay until they're ticked off, even when the check
          // adds the same thing from stock: they can have their own amount and note.
          ...current.shoppingList.filter(
            (entry) => entry.shoppingStoreType === storeType && entry.oneTime && !entry.purchased,
          ),
        ],
      });
      successFeedback();
    },
    [commit],
  );

  const addToBuyList = useCallback((itemId: string, storeType: string) => {
    const current = currentDataRef.current;
    const item = current.items.find((candidate) => candidate.id === itemId);
    if (!item || !item.storeTypes.includes(storeType)) return false;
    const entryId = JSON.stringify([item.id, storeType]);
    const existing = current.shoppingList.find((entry) => entry.entryId === entryId);
    if (existing && !existing.purchased) return false;
    const entry: BuyListItem = { ...item, entryId, shoppingStoreType: storeType, purchased: false };
    // A ticked-off entry comes back where it was; otherwise it goes at the end.
    commit({
      ...current,
      shoppingList: existing
        ? current.shoppingList.map((candidate) => (candidate.entryId === entryId ? entry : candidate))
        : [...current.shoppingList, entry],
    });
    tapFeedback();
    return true;
  }, [commit]);

  const addOneTimeItem = useCallback((draft: OneTimeItemDraft) => {
    const current = currentDataRef.current;
    const name = draft.name.trim();
    const store = matchSpelling(draft.store, [
      ...current.items.flatMap((item) => item.storeTypes),
      ...current.shoppingList.map((entry) => entry.shoppingStoreType),
      ...current.recentStores,
    ]);
    if (!name) return 'Add what you need.';
    if (!store) return 'Choose where you will buy it.';
    if (!Number.isInteger(draft.quantity) || draft.quantity < 1) {
      return 'Enter how many you need.';
    }
    const nameKey = itemIdFromName(name);
    const storeKey = store.toLocaleLowerCase();
    const alreadyListed = current.shoppingList.some(
      (entry) =>
        !entry.purchased &&
        entry.shoppingStoreType.toLocaleLowerCase() === storeKey &&
        itemIdFromName(entry.name) === nameKey,
    );
    if (alreadyListed) return `${name} is already on your list for ${store}.`;

    const id = oneTimeEntryId();
    const entry: BuyListItem = {
      id,
      name,
      minimumQuantity: 0,
      restockQuantity: draft.quantity,
      unit: draft.unit.trim(),
      location: '',
      storeTypes: [store],
      createdAt: Date.now(),
      entryId: JSON.stringify([id, store]),
      shoppingStoreType: store,
      purchased: false,
      oneTime: true,
      ...(readNote(draft.note) ? { note: readNote(draft.note) } : {}),
      ...(readPrice(draft.price) !== undefined ? { price: readPrice(draft.price) } : {}),
    };
    commit({
      ...current,
      shoppingList: [...current.shoppingList, entry],
      recentStores: rememberPlace(store, current.recentStores),
    });
    tapFeedback();
    return null;
  }, [commit]);

  const removeFromBuyList = useCallback((entryId: string) => {
    const list = currentDataRef.current.shoppingList;
    const index = list.findIndex((entry) => entry.entryId === entryId);
    if (index < 0) return null;
    const removed = list[index];
    commit({
      ...currentDataRef.current,
      shoppingList: list.filter((entry) => entry.entryId !== entryId),
    });
    return () => {
      const current = currentDataRef.current;
      // Not if it's back already, or the same thing was added again meanwhile.
      const nameKey = itemIdFromName(removed.name);
      const storeKey = removed.shoppingStoreType.toLocaleLowerCase();
      const alreadyListed = current.shoppingList.some(
        (entry) =>
          entry.entryId === removed.entryId ||
          (!entry.purchased &&
            entry.shoppingStoreType.toLocaleLowerCase() === storeKey &&
            itemIdFromName(entry.name) === nameKey),
      );
      if (alreadyListed) return;
      commit({
        ...current,
        shoppingList: [
          ...current.shoppingList.slice(0, index),
          removed,
          ...current.shoppingList.slice(index),
        ],
      });
    };
  }, [commit]);

  const setBuyListQuantity = useCallback((entryId: string, quantity: number | undefined) => {
    const current = currentDataRef.current;
    if (!current.shoppingList.some((entry) => entry.entryId === entryId)) return;
    commit({
      ...current,
      shoppingList: current.shoppingList.map((entry) =>
        entry.entryId === entryId ? withAmount(entry, quantity) : entry,
      ),
    });
  }, [commit]);

  const togglePurchased = useCallback((entryId: string) => {
    const current = currentDataRef.current;
    commit({
      ...current,
      shoppingList: current.shoppingList.map((item) =>
        item.entryId === entryId ? { ...item, purchased: !item.purchased } : item,
      ),
    });
    tapFeedback();
  }, [commit]);

  const clearPurchased = useCallback(() => {
    const current = currentDataRef.current;
    commit({ ...current, shoppingList: current.shoppingList.filter((item) => !item.purchased) });
  }, [commit]);

  const importBackup = useCallback(
    (data: unknown) => {
      if (loadProblem) throw new Error(IMPORT_BLOCKED[loadProblem]);
      const record = Array.isArray(data) ? {} : asRecord(data);
      const source =
        Array.isArray(data)
          ? data
          : record.items;
      const listSource = Array.isArray(record.shoppingList)
        ? record.shoppingList
        : [];
      const hasSavedSuggestions =
        (Array.isArray(record.recentLocations) &&
          record.recentLocations.length > 0) ||
        (Array.isArray(record.recentStores) &&
          record.recentStores.length > 0);
      if (
        !Array.isArray(source) ||
        (source.length === 0 &&
          listSource.length === 0 &&
          !hasSavedSuggestions)
      ) {
        throw new Error('The JSON does not contain any saved Home Stock data.');
      }

      const normalizedBackup = normalizeSavedData({
        items: source,
        shoppingList: listSource,
        recentLocations: record.recentLocations,
        recentStores: record.recentStores,
      }, true);
      const knownIds = new Set(items.map((item) => item.id));
      const itemsByName = new Map(
        items.map((item) => [itemIdFromName(item.name), item] as const),
      );
      const importedItemIdByName = new Map<string, string>();
      const newItems: StockItem[] = [];
      let skippedCount = 0;
      for (const item of normalizedBackup.items) {
        const nameKey = itemIdFromName(item.name);
        const existing = itemsByName.get(nameKey);
        if (existing) {
          skippedCount += 1;
          importedItemIdByName.set(nameKey, existing.id);
          continue;
        }
        if (knownIds.has(item.id)) {
          skippedCount += 1;
          continue;
        }
        knownIds.add(item.id);
        itemsByName.set(nameKey, item);
        importedItemIdByName.set(nameKey, item.id);
        newItems.push(item);
      }

      const remappedShoppingList = normalizedBackup.shoppingList.map((entry) => {
        if (entry.oneTime) return entry;
        const itemId = importedItemIdByName.get(itemIdFromName(entry.name));
        if (!itemId) return entry;
        return {
          ...entry,
          id: itemId,
          entryId: JSON.stringify([itemId, entry.shoppingStoreType]),
        };
      });
      const knownEntryIds = new Set(
        shoppingList.map((entry) => entry.entryId),
      );
      const newShoppingList = remappedShoppingList.filter((entry) => {
        if (knownEntryIds.has(entry.entryId)) {
          return false;
        }
        knownEntryIds.add(entry.entryId);
        return true;
      });

      setItems((current) => [...current, ...newItems]);
      setShoppingList((current) => [...current, ...newShoppingList]);
      setRecentLocations((current) =>
        uniquePlaces([...normalizedBackup.recentLocations, ...current]),
      );
      setRecentStores((current) =>
        uniquePlaces([...normalizedBackup.recentStores, ...current]),
      );
      successFeedback();
      return {
        importedCount: newItems.length,
        skippedCount,
        shoppingListAddedCount: newShoppingList.length,
      };
    },
    [items, loadProblem, shoppingList],
  );

  const value = useMemo(
    () => ({
      ...savedData,
      isLoading,
      // A load problem stays visible until it is fixed.
      storageError: loadProblem ? LOAD_ERRORS[loadProblem] : storageError,
      loadProblem,
      loadNotice,
      dismissLoadNotice,
      retryLoad,
      startFresh,
      savedCopyCount,
      getRecoveryData,
      deleteSavedCopies,
      saveItem,
      deleteItem,
      createBuyList,
      setBuyListQuantity,
      addToBuyList,
      addOneTimeItem,
      removeFromBuyList,
      togglePurchased,
      clearPurchased,
      flushSaves,
      importBackup,
    }),
    [
      savedData,
      isLoading,
      loadProblem,
      loadNotice,
      dismissLoadNotice,
      retryLoad,
      startFresh,
      savedCopyCount,
      getRecoveryData,
      deleteSavedCopies,
      storageError,
      saveItem,
      deleteItem,
      createBuyList,
      setBuyListQuantity,
      addToBuyList,
      addOneTimeItem,
      removeFromBuyList,
      togglePurchased,
      clearPurchased,
      flushSaves,
      importBackup,
    ],
  );

  return <StockContext.Provider value={value}>{children}</StockContext.Provider>;
}

export function useStock() {
  const value = useContext(StockContext);
  if (!value) throw new Error('useStock must be used inside StockProvider.');
  return value;
}