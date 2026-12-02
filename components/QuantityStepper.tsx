import { Feather } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { fewer, MAX_AMOUNT, more } from '@/utils/amount';
import { tapFeedback } from '@/utils/haptics';

type Props = {
  // Undefined means no amount.
  value: number | undefined;
  // The amount as shown, like "4 L" or "No amount".
  valueText: string;
  onChange: (value: number | undefined) => void;
  // What a screen reader calls it, like "How many Milk to add".
  label: string;
  testID: string;
};

const ACTIONS = [{ name: 'increment' }, { name: 'decrement' }] as const;

/**
 * Minus and plus around an amount. Screen readers treat it as one control:
 * swipe up or down to change the amount.
 */
export function QuantityStepper({ value, valueText, onChange, label, testID }: Props) {
  const colors = useColors();
  const canLower = value !== undefined;
  const canRaise = value === undefined || value < MAX_AMOUNT;

  function change(next: number | undefined) {
    tapFeedback();
    onChange(next);
  }

  function onAccessibilityAction(event: AccessibilityActionEvent) {
    if (event.nativeEvent.actionName === 'increment' && canRaise) change(more(value));
    if (event.nativeEvent.actionName === 'decrement' && canLower) change(fewer(value));
  }

  const buttonStyle = (enabled: boolean) => ({ pressed }: { pressed: boolean }) => [
    styles.button,
    { backgroundColor: colors.secondary, opacity: enabled ? (pressed ? 0.6 : 1) : 0.35 },
  ];

  return (
    <View
      accessible
      accessibilityActions={ACTIONS}
      accessibilityLabel={label}
      accessibilityRole="adjustable"
      accessibilityValue={{ text: valueText }}
      onAccessibilityAction={onAccessibilityAction}
      style={[styles.stepper, { backgroundColor: colors.card, borderColor: colors.border }]}
      testID={testID}
    >
      <Pressable
        disabled={!canLower}
        hitSlop={4}
        onPress={() => change(fewer(value))}
        style={buttonStyle(canLower)}
        testID={`${testID}-less`}
      >
        <Feather name="minus" size={17} color={colors.primary} />
      </Pressable>
      <Text
        numberOfLines={1}
        style={[styles.value, { color: value === undefined ? colors.mutedForeground : colors.foreground }]}
        testID={`${testID}-value`}
      >
        {valueText}
      </Text>
      <Pressable
        disabled={!canRaise}
        hitSlop={4}
        onPress={() => change(more(value))}
        style={buttonStyle(canRaise)}
        testID={`${testID}-more`}
      >
        <Feather name="plus" size={17} color={colors.primary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 16, padding: 4 },
  button: { height: 40, width: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  value: { minWidth: 76, maxWidth: 140, textAlign: 'center', fontFamily: 'Inter_700Bold', fontSize: 15 },
});
