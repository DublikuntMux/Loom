// input-format: a controlled TextInput that reformats every keystroke (digits grouped with '.', a ' €'
// suffix), the "send money" field from the flicker comparison. Stock React Native draws the raw edit
// first and the formatted value a few frames later; this screen measures how many frames that takes.
import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {useLoomSignal} from 'react-native-loom';
import {Screen, useScreenReady} from '../components/common';
import {tc, themeColors, themedSheet} from '../theme';

export function formatAmount(text: string): string {
  const digits = text.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (digits.length === 0) {
    return '';
  }
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' €';
}

export function InputFormatScreen({multiline = false}: {multiline?: boolean}) {
  const [value, setValue] = useState('');
  useScreenReady(multiline ? 'input-format-multiline' : 'input-format', true);
  return (
    <Screen style={styles.root}>
      <Text style={styles.label}>Amount</Text>
      <TextInput
        testID="input-format-field"
        autoFocus
        value={value}
        onChangeText={text => setValue(formatAmount(text))}
        keyboardType="number-pad"
        multiline={multiline}
        placeholder="0 €"
        placeholderTextColor={themeColors().sub}
        style={styles.field}
      />
      {/* Tap test: the pressed state is a React state change (not Pressable's own style), so it
          needs a JS round trip; native logs the first draw whose label says pressed. */}
      <TapTarget />
    </Screen>
  );
}

const styles = themedSheet(c => StyleSheet.create({
  root: {padding: 24},
  label: {fontSize: 14, color: c.sub, marginBottom: 8},
  field: {fontSize: 32, fontWeight: '600', paddingVertical: 8, color: c.text},
  tap: {marginTop: 32, height: 120, borderRadius: 12, backgroundColor: c.card},
  tapPressed: {backgroundColor: c.primary, opacity: 0.5},
}));

function TapTarget() {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable onPressIn={() => setPressed(true)} onPressOut={() => setPressed(false)}>
      <View accessibilityLabel="tap-target" collapsable={false} style={[styles.tap, pressed && styles.tapPressed]} />
    </Pressable>
  );
}

// The same screen with Loom state: the amount is a signal (the TextInput sends each formatted keystroke to native
// with no render) and the tap target is a Pressable whose function style is bound to its pressed state.
export function InputFormatSignalScreen({multiline = false}: {multiline?: boolean}) {
  const amount = useLoomSignal('');
  useScreenReady(multiline ? 'input-format-signal-multiline' : 'input-format-signal', true);
  return (
    <Screen style={styles.root}>
      <Text style={styles.label}>Amount</Text>
      <TextInput
        testID="input-format-field"
        autoFocus
        value={amount.value}
        onChangeText={text => (amount.value = formatAmount(text))}
        keyboardType="number-pad"
        multiline={multiline}
        placeholder="0 €"
        placeholderTextColor={themeColors().sub}
        style={styles.field}
      />
      <Pressable accessibilityLabel="tap-target" style={({pressed}) => [styles.tap, pressed && styles.tapPressed]} />
    </Screen>
  );
}

// The multiline variants: the same fields backed by UITextView on iOS.
export const InputFormatMultilineScreen = () => <InputFormatScreen multiline />;
export const InputFormatSignalMultilineScreen = () => <InputFormatSignalScreen multiline />;

// input-upper: a signal TextInput that upper-cases what is typed, for checking that text written in place
// keeps emoji, modifier sequences, combining marks and newlines intact.
function InputUpperScreen({multiline}: {multiline: boolean}) {
  const text = useLoomSignal('');
  useScreenReady(multiline ? 'input-upper-multiline' : 'input-upper', true);
  return (
    <Screen style={styles.root}>
      <TextInput
        testID="input-format-field"
        autoFocus
        value={text.value}
        onChangeText={t => (text.value = t.toUpperCase())}
        autoCorrect={false}
        spellCheck={false}
        autoCapitalize="none"
        multiline={multiline}
        style={styles.field}
      />
    </Screen>
  );
}
export const InputUpperSingleScreen = () => <InputUpperScreen multiline={false} />;

// input-upper-native: the same result with the native filter (`textCase`, `allowedCharacters`): no keystroke is
// rewritten by JS, so nothing is undone on screen.
function InputUpperNativeScreen({multiline}: {multiline: boolean}) {
  const text = useLoomSignal('');
  useScreenReady(multiline ? 'input-upper-native-multiline' : 'input-upper-native', true);
  return (
    <Screen style={styles.root}>
      <TextInput
        testID="input-format-field"
        autoFocus
        value={text.value}
        onChangeText={t => (text.value = t)}
        textCase="upper"
        allowedCharacters="alphanumeric"
        autoCorrect={false}
        spellCheck={false}
        autoCapitalize="none"
        multiline={multiline}
        style={styles.field}
      />
    </Screen>
  );
}
export const InputUpperNativeSingleScreen = () => <InputUpperNativeScreen multiline={false} />;
export const InputUpperNativeMultilineScreen = () => <InputUpperNativeScreen multiline />;
export const InputUpperMultilineScreen = () => <InputUpperScreen multiline />;

// input-upper-state: the same upper-casing with React state, so stock React Native runs it too (IME composition
// and in-place writes compared against stock).
function InputUpperStateScreen({multiline}: {multiline: boolean}) {
  const [text, setText] = useState('');
  useScreenReady(multiline ? 'input-upper-state-multiline' : 'input-upper-state', true);
  return (
    <Screen style={styles.root}>
      <TextInput
        testID="input-format-field"
        autoFocus
        value={text}
        onChangeText={t => setText(t.toUpperCase())}
        autoCorrect={false}
        spellCheck={false}
        autoCapitalize="none"
        multiline={multiline}
        style={styles.field}
      />
    </Screen>
  );
}
export const InputUpperStateSingleScreen = () => <InputUpperStateScreen multiline={false} />;
export const InputUpperStateMultilineScreen = () => <InputUpperStateScreen multiline />;
