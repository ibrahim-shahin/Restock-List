import React from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, type ScrollViewProps } from 'react-native';

/**
 * A scrolling form that stays clear of the keyboard: once the keyboard is
 * open, the form makes room for it at the bottom, and Android keeps the
 * field you are typing in on screen. It only uses React Native's own
 * keyboard events, which come after the keyboard has finished moving.
 */
export function FormScrollView({ keyboardShouldPersistTaps = 'handled', ...props }: ScrollViewProps) {
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill}>
      <ScrollView keyboardShouldPersistTaps={keyboardShouldPersistTaps} {...props} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
