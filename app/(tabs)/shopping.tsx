import { Feather } from '@expo/vector-icons';
import { router, useIsFocused } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Platform,
  Pressable,
  Share,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QuantityStepper } from '@/components/QuantityStepper';
import { MenuButton } from '@/components/SideMenu';
import { useColors } from '@/hooks/useColors';
import { useKeepScreenOn } from '@/hooks/useKeepScreenOn';
import { useSettings } from '@/state/Settings';
import { useStock } from '@/state/StockContext';
import type { BuyListItem } from '@/state/StockContext';
import { itemEmoji } from '@/utils/emoji';
import { estimateTotal, formatPrice, lineTotal } from '@/utils/price';

const UNDO_SECONDS = 5;

// Empty when the item has no amount to buy.
function quantityLabel(item: BuyListItem): string {
  if (item.restockQuantity === undefined) return '';
  return `${item.restockQuantity} ${item.unit || (item.restockQuantity === 1 ? 'unit' : 'units')}`;
}

// How long the undo bar stays. With a screen reader on it stays until it's
// used, so there's time to reach it; otherwise as long as the phone
// recommends, and at least UNDO_SECONDS.
async function undoTimeout(): Promise<number | null> {
  const shortest = UNDO_SECONDS * 1000;
  try {
    if (await AccessibilityInfo.isScreenReaderEnabled()) return null;
    const recommended: unknown = await AccessibilityInfo.getRecommendedTimeoutMillis?.(shortest);
    return typeof recommended === 'number' ? Math.max(recommended, shortest) : shortest;
  } catch {
    return shortest;
  }
}

function BuyRow({
  item,
  priceText,
  isEditingAmount,
  onToggle,
  onRemove,
  onEditAmount,
  onAmountChange,
}: {
  item: BuyListItem;
  // The line's cost, when prices are on and the item has one.
  priceText?: string;
  // Whether the row under it, for changing how many to buy, is open.
  isEditingAmount: boolean;
  onToggle: () => void;
  onRemove: () => void;
  // Opens or closes that row.
  onEditAmount: () => void;
  onAmountChange: (amount: number | undefined) => void;
}) {
  const colors = useColors();
  const amount = quantityLabel(item);
  const showEditor = isEditingAmount && !item.purchased;

  return (
    <View style={[styles.buyEntry, { borderBottomColor: colors.border }]}>
      <View style={styles.buyRow}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: item.purchased }}
          accessibilityLabel={[
            `${item.purchased ? 'Mark not purchased' : 'Mark purchased'}: ${item.name}`,
            quantityLabel(item),
            priceText,
            item.note,
            item.oneTime ? 'just this once' : item.location,
          ]
            .filter(Boolean)
            .join(', ')}
          onPress={onToggle}
          style={({ pressed }) => [styles.buyToggle, pressed && styles.pressed]}
          testID={`buy-item-${item.id}`}
        >
          <View
            style={[
              styles.checkbox,
              {
                backgroundColor: item.purchased ? colors.primary : 'transparent',
                borderColor: item.purchased ? colors.primary : colors.mutedForeground,
              },
            ]}
          >
            {item.purchased ? (
              <Feather name="check" size={13} color={colors.primaryForeground} />
            ) : null}
          </View>
          <Text style={[styles.buyEmoji, item.purchased && styles.faded]}>{itemEmoji(item)}</Text>
          <View style={styles.buyDetails}>
            <Text
              style={[
                styles.buyName,
                { color: item.purchased ? colors.mutedForeground : colors.foreground },
                item.purchased && styles.strikethrough,
              ]}
            >
              {item.name}
            </Text>
            {item.note ? (
              <Text
                numberOfLines={2}
                style={[styles.buyNote, { color: colors.foreground }]}
                testID={`buy-note-${item.id}`}
              >
                {item.note}
              </Text>
            ) : null}
            {item.oneTime ? (
              <View style={styles.oneTimeLine}>
                <Feather name="zap" size={10} color={colors.primary} />
                <Text style={[styles.oneTimeText, { color: colors.primary }]}>Just this once</Text>
              </View>
            ) : (
              <Text style={[styles.buyLocation, { color: colors.mutedForeground }]}>
                {item.location}
              </Text>
            )}
            {priceText ? (
              <Text style={[styles.buyPrice, { color: colors.mutedForeground }]} testID={`buy-price-${item.id}`}>
                {priceText}
              </Text>
            ) : null}
          </View>
          {item.purchased && amount ? (
            <View style={[styles.quantityPill, { backgroundColor: colors.accent }]}>
              <Text style={[styles.quantityText, { color: colors.primary }]}>{amount}</Text>
            </View>
          ) : null}
        </Pressable>
        {/* Its own button beside the item, so ticking the item off stays one tap. */}
        {!item.purchased ? (
          <Pressable
            accessibilityLabel={`Change how many ${item.name}: ${amount || 'no amount'}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: showEditor }}
            hitSlop={6}
            onPress={onEditAmount}
            style={({ pressed }) => [
              styles.quantityPill,
              styles.quantityButton,
              { backgroundColor: showEditor ? colors.primary : colors.accent },
              pressed && styles.pressed,
            ]}
            testID={`buy-amount-${item.id}`}
          >
            {amount ? null : (
              <Feather name="plus" size={11} color={showEditor ? colors.primaryForeground : colors.primary} />
            )}
            <Text
              numberOfLines={1}
              style={[styles.quantityText, { color: showEditor ? colors.primaryForeground : colors.primary }]}
            >
              {amount || 'Amount'}
            </Text>
          </Pressable>
        ) : null}
        {item.oneTime ? (
          <Pressable
            accessibilityLabel={`Remove ${item.name} from the buy list`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={onRemove}
            style={({ pressed }) => [styles.removeButton, pressed && styles.pressed]}
            testID={`remove-buy-item-${item.id}`}
          >
            <Feather name="x" size={15} color={colors.mutedForeground} />
          </Pressable>
        ) : null}
      </View>
      {showEditor ? (
        <View style={styles.amountEditor} testID={`amount-editor-${item.id}`}>
          <Text style={[styles.amountEditorLabel, { color: colors.mutedForeground }]}>How many to buy</Text>
          <QuantityStepper
            label={`How many ${item.name} to buy`}
            onChange={onAmountChange}
            testID={`buy-amount-stepper-${item.id}`}
            value={item.restockQuantity}
            valueText={amount || 'No amount'}
          />
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={onEditAmount}
            style={({ pressed }) => [styles.amountDone, pressed && styles.pressed]}
            testID={`amount-done-${item.id}`}
          >
            <Text style={[styles.amountDoneText, { color: colors.primary }]}>Done</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export default function ShoppingListScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { shoppingList, items, togglePurchased, clearPurchased, removeFromBuyList, setBuyListQuantity } =
    useStock();
  // The entry whose amount is being changed, if any.
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  // The last removed one-time item, which can be put back for a few seconds.
  const [undo, setUndo] = useState<{ name: string; restore: () => void } | null>(null);

  useEffect(() => {
    if (!undo) return;
    let isActive = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    undoTimeout().then((delay) => {
      if (isActive && delay !== null) timeout = setTimeout(() => setUndo(null), delay);
    });
    return () => {
      isActive = false;
      clearTimeout(timeout);
    };
  }, [undo]);

  function remove(item: BuyListItem) {
    const restore = removeFromBuyList(item.entryId);
    if (!restore) return;
    setUndo({ name: item.name, restore });
    AccessibilityInfo.announceForAccessibility(`Removed ${item.name}. Undo is available.`);
  }
  const { settings } = useSettings();
  const isFocused = useIsFocused();
  // Only while this tab is showing, so it never keeps the screen on elsewhere.
  useKeepScreenOn(settings.keepScreenOn && isFocused);
  const activeItems = shoppingList.filter((item) => !item.purchased);
  const purchasedItems = shoppingList.filter((item) => item.purchased);
  const storeGroups = [...new Set(shoppingList.map((item) => item.shoppingStoreType))];
  const showPrices = settings.showPrices;
  const priceOf = (item: BuyListItem) => {
    const line = showPrices ? lineTotal(item) : undefined;
    return line === undefined ? undefined : formatPrice(line, settings.currency, settings.priceDecimals);
  };
  // " — 2 L, 2.50 JD" in a shared list, or nothing when there's neither.
  const shareDetails = (item: BuyListItem) => {
    const details = [quantityLabel(item), priceOf(item)].filter(Boolean).join(', ');
    return details ? ` — ${details}` : '';
  };
  const estimate = estimateTotal(shoppingList);
  const estimateText = `About ${formatPrice(estimate.total, settings.currency, settings.priceDecimals)} still to spend${
    estimate.unpriced > 0
      ? ` (${estimate.unpriced} ${estimate.unpriced === 1 ? 'item has' : 'items have'} no price)`
      : ''
  }`;

  function shareBuyList() {
    const message = [
      'Home Stock buy list',
      '',
      ...storeGroups.flatMap((store) => [
        store,
        ...shoppingList
          .filter((item) => item.shoppingStoreType === store)
          .map(
            (item) =>
              `${item.purchased ? '✓' : '•'} ${item.name}${shareDetails(item)}${item.oneTime ? '' : ` (${item.location})`}${item.note ? ` — ${item.note}` : ''}`,
          ),
        '',
      ]),
      ...(showPrices && estimate.total > 0
        ? [estimateText]
        : []),
    ].join('\n').trim();

    void Share.share({ message, title: 'Home Stock buy list' }).catch(() => {
      Alert.alert('Could not share', 'Please try sharing your buy list again.');
    });
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {/* First in reading order, so a screen reader reaches Undo quickly. */}
      {undo ? (
        <View
          accessibilityLiveRegion="polite"
          style={[
            styles.undoBar,
            { backgroundColor: colors.foreground, bottom: insets.bottom + (Platform.OS === 'web' ? 96 : 72) },
          ]}
          testID="undo-bar"
        >
          <Text style={[styles.undoText, { color: colors.background }]} numberOfLines={1}>
            Removed {undo.name}
          </Text>
          <Pressable
            accessibilityLabel={`Undo removing ${undo.name}`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              undo.restore();
              setUndo(null);
            }}
            style={({ pressed }) => [styles.undoButton, pressed && styles.pressed]}
            testID="undo-remove-button"
          >
            <Text style={[styles.undoButtonText, { color: colors.background }]}>Undo</Text>
          </Pressable>
        </View>
      ) : null}
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + (Platform.OS === 'web' ? 67 : 12),
            paddingBottom: insets.bottom + (Platform.OS === 'web' ? 118 : 104),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.headerTop}>
            <MenuButton />
            <View style={[styles.titleIcon, { backgroundColor: colors.accent }]}>
              <Feather name="shopping-bag" size={18} color={colors.primary} />
            </View>
          </View>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>READY WHEN YOU ARE</Text>
          <Text style={[styles.title, { color: colors.foreground }]}>Buy list</Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            {shoppingList.length === 0
              ? 'Run a stock check and your next trip will be sorted.'
              : activeItems.length === 0
                ? 'Everything has been picked up. Nice work.'
                : `${activeItems.length} ${activeItems.length === 1 ? 'thing' : 'things'} to pick up, sorted by store.`}
          </Text>
        </View>

        {shoppingList.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.card }]}>
            <View style={[styles.emptyIcon, { backgroundColor: colors.accent }]}>
              <Feather name="check-square" size={22} color={colors.primary} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
              Your list is clear
            </Text>
            <Text style={[styles.emptyCopy, { color: colors.mutedForeground }]}>
              Check what you have at home and anything below its minimum will show up here.
            </Text>
            <Pressable
              onPress={() => router.push('/stock-check')}
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: colors.primary },
                pressed && styles.pressed,
              ]}
              testID="empty-check-stock-button"
            >
              <Feather name="clipboard" size={16} color={colors.primaryForeground} />
              <Text style={[styles.primaryButtonText, { color: colors.primaryForeground }]}>
                Check stock
              </Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/one-time-item')}
              style={styles.addLink}
              testID="empty-add-one-time-item"
            >
              <Feather name="zap" size={14} color={colors.primary} />
              <Text style={[styles.addLinkText, { color: colors.primary }]}>
                Add a one-time item
              </Text>
            </Pressable>
            {items.length === 0 ? (
              <Pressable
                onPress={() => router.push('/item-form')}
                style={styles.addLink}
                testID="empty-buy-list-add-item"
              >
                <Text style={[styles.addLinkText, { color: colors.primary }]}>
                  Add your first item
                </Text>
                <Feather name="arrow-right" size={14} color={colors.primary} />
              </Pressable>
            ) : null}
          </View>
        ) : (
          <>
            <View style={[styles.progressCard, { backgroundColor: colors.card }]}>
              <View style={styles.progressCopy}>
                <Text style={[styles.progressLabel, { color: colors.mutedForeground }]}>
                  SHOPPING PROGRESS
                </Text>
                <Text style={[styles.progressTitle, { color: colors.foreground }]}>
                  {purchasedItems.length} of {shoppingList.length} picked up
                </Text>
                {showPrices && estimate.total > 0 ? (
                  <Text style={[styles.estimate, { color: colors.mutedForeground }]} testID="trip-estimate">
                    {estimateText}
                  </Text>
                ) : null}
              </View>
              <View
                style={[
                  styles.progressIcon,
                  { backgroundColor: colors.accent },
                ]}
              >
                <Feather
                  name={activeItems.length === 0 ? 'check' : 'shopping-cart'}
                  size={17}
                  color={colors.primary}
                />
              </View>
              <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      backgroundColor: colors.primary,
                      width: `${(purchasedItems.length / shoppingList.length) * 100}%`,
                    },
                  ]}
                />
              </View>
            </View>

            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/one-time-item')}
                style={({ pressed }) => [
                  styles.shareButton,
                  { backgroundColor: colors.primary },
                  pressed && styles.pressed,
                ]}
                testID="add-one-time-item-button"
              >
                <Feather name="plus" size={15} color={colors.primaryForeground} />
                <Text style={[styles.shareText, { color: colors.primaryForeground }]}>
                  One-time item
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={shareBuyList}
                style={({ pressed }) => [
                  styles.shareButton,
                  { backgroundColor: colors.secondary },
                  pressed && styles.pressed,
                ]}
                testID="share-buy-list-button"
              >
                <Feather name="share-2" size={15} color={colors.primary} />
                <Text style={[styles.shareText, { color: colors.primary }]}>
                  Share
                </Text>
              </Pressable>
            </View>

            {storeGroups.map((storeType) => {
              const group = shoppingList.filter((item) => item.shoppingStoreType === storeType);
              return (
                <View key={storeType} style={styles.storeGroup}>
                  <View style={styles.storeHeading}>
                    <View style={[styles.storeIcon, { backgroundColor: colors.accent }]}>
                      <Feather name="map-pin" size={14} color={colors.primary} />
                    </View>
                    <Text style={[styles.storeTitle, { color: colors.foreground }]}>
                      {storeType}
                    </Text>
                    <Text style={[styles.storeCount, { color: colors.mutedForeground }]}>
                      {showPrices && estimateTotal(group).total > 0
                        ? `${formatPrice(estimateTotal(group).total, settings.currency, settings.priceDecimals)} · ${group.length}`
                        : group.length}
                    </Text>
                  </View>
                  <View style={[styles.groupCard, { backgroundColor: colors.card }]}>
                    {group.map((item) => (
                      <BuyRow
                        key={item.entryId}
                        item={item}
                        priceText={priceOf(item)}
                        isEditingAmount={editingEntryId === item.entryId}
                        onToggle={() => togglePurchased(item.entryId)}
                        onRemove={() => remove(item)}
                        onEditAmount={() =>
                          setEditingEntryId((current) => (current === item.entryId ? null : item.entryId))
                        }
                        onAmountChange={(amount) => setBuyListQuantity(item.entryId, amount)}
                      />
                    ))}
                    <Pressable
                      accessibilityLabel={`Add a one-time item for ${storeType}`}
                      accessibilityRole="button"
                      onPress={() =>
                        router.push({ pathname: '/one-time-item', params: { store: storeType } })
                      }
                      style={({ pressed }) => [styles.addHereRow, pressed && styles.pressed]}
                      testID={`add-one-time-item-${storeType}`}
                    >
                      <Feather name="plus" size={14} color={colors.mutedForeground} />
                      <Text style={[styles.addHereText, { color: colors.mutedForeground }]}>
                        Add something for this trip
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}

            {purchasedItems.length > 0 ? (
              <Pressable
                onPress={clearPurchased}
                style={({ pressed }) => [
                  styles.clearButton,
                  { borderColor: colors.border },
                  pressed && styles.pressed,
                ]}
                testID="clear-purchased-button"
              >
                <Feather name="trash-2" size={14} color={colors.mutedForeground} />
                <Text style={[styles.clearText, { color: colors.mutedForeground }]}>
                  Clear picked-up items
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => router.push('/stock-check')}
              style={({ pressed }) => [
                styles.secondaryButton,
                { backgroundColor: colors.secondary },
                pressed && styles.pressed,
              ]}
              testID="repeat-stock-check-button"
            >
              <Feather name="refresh-cw" size={14} color={colors.primary} />
              <Text style={[styles.secondaryButtonText, { color: colors.primary }]}>
                Check stock again
              </Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: 22, gap: 20 },
  header: { gap: 8 },
  headerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  titleIcon: { height: 41, width: 41, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { fontFamily: 'Inter_700Bold', fontSize: 10, letterSpacing: 1.5 },
  title: { fontFamily: 'Inter_700Bold', fontSize: 31, letterSpacing: -0.9 },
  subtitle: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 19, maxWidth: 320 },
  emptyCard: { alignItems: 'center', borderRadius: 22, padding: 24, gap: 12, marginTop: 3 },
  emptyIcon: { height: 51, width: 51, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontFamily: 'Inter_700Bold', fontSize: 17 },
  emptyCopy: { fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 19, textAlign: 'center', maxWidth: 280 },
  primaryButton: { minHeight: 47, borderRadius: 15, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, marginTop: 4 },
  primaryButtonText: { fontFamily: 'Inter_700Bold', fontSize: 13 },
  addLink: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1, padding: 5 },
  addLinkText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  progressCard: { borderRadius: 20, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  progressCopy: { flex: 1, gap: 5 },
  progressLabel: { fontFamily: 'Inter_700Bold', fontSize: 9, letterSpacing: 1.2 },
  progressTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  estimate: { fontFamily: 'Inter_500Medium', fontSize: 11, lineHeight: 16 },
  buyPrice: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  progressIcon: { height: 36, width: 36, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  progressTrack: { position: 'absolute', left: 16, right: 16, bottom: 0, height: 3, borderBottomLeftRadius: 10, borderBottomRightRadius: 10, overflow: 'hidden' },
  progressFill: { height: 3, borderRadius: 3 },
  actionRow: { flexDirection: 'row', gap: 10 },
  shareButton: { flex: 1, minHeight: 44, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  oneTimeLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  oneTimeText: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  removeButton: { height: 36, width: 28, alignItems: 'center', justifyContent: 'center' },
  addHereRow: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 8 },
  addHereText: { fontFamily: 'Inter_500Medium', fontSize: 12 },
  shareText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  storeGroup: { gap: 9 },
  storeHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 2 },
  storeIcon: { height: 26, width: 26, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  storeTitle: { fontFamily: 'Inter_700Bold', fontSize: 14, flex: 1 },
  storeCount: { fontFamily: 'Inter_500Medium', fontSize: 11 },
  groupCard: { borderRadius: 18, overflow: 'hidden', paddingHorizontal: 13 },
  buyEntry: { borderBottomWidth: StyleSheet.hairlineWidth },
  buyRow: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 8 },
  buyToggle: { flex: 1, minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 11 },
  checkbox: { height: 22, width: 22, borderRadius: 8, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  buyEmoji: { fontSize: 20 },
  faded: { opacity: 0.45 },
  buyDetails: { flex: 1, gap: 4 },
  buyName: { fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  buyLocation: { fontFamily: 'Inter_400Regular', fontSize: 10 },
  buyNote: { fontFamily: 'Inter_500Medium', fontSize: 11, lineHeight: 15, opacity: 0.8 },
  strikethrough: { textDecorationLine: 'line-through' },
  quantityPill: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 11, maxWidth: 118 },
  quantityText: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  quantityButton: { minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 4 },
  amountEditor: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 12, paddingLeft: 33 },
  amountEditorLabel: { flex: 1, fontFamily: 'Inter_500Medium', fontSize: 11 },
  amountDone: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 4 },
  amountDoneText: { fontFamily: 'Inter_700Bold', fontSize: 12 },
  clearButton: { minHeight: 43, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14 },
  clearText: { fontFamily: 'Inter_500Medium', fontSize: 11 },
  secondaryButton: { minHeight: 46, borderRadius: 15, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
  secondaryButtonText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  undoBar: { position: 'absolute', zIndex: 10, left: 16, right: 16, minHeight: 50, borderRadius: 16, paddingLeft: 16, paddingRight: 6, flexDirection: 'row', alignItems: 'center', gap: 8, elevation: 6 },
  undoText: { flex: 1, fontFamily: 'Inter_500Medium', fontSize: 13 },
  undoButton: { minHeight: 40, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  undoButtonText: { fontFamily: 'Inter_700Bold', fontSize: 13, textDecorationLine: 'underline' },
  pressed: { opacity: 0.7 },
});