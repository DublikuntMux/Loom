// Without `react-native-loom/props`, React Native's types stay unchanged.
import {TextInput, View} from 'react-native';
import {Loom} from 'react-native-loom';

Loom.propCheck = true;
// @ts-expect-error `transition` is opt-in (react-native-loom/props).
export const view = <View style={{transition: 200}} />;
// @ts-expect-error `textCase` is opt-in (react-native-loom/props).
export const input = <TextInput textCase="upper" />;
