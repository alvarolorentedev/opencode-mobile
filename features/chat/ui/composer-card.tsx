import { useState, type ReactNode } from 'react';
import { Platform, useWindowDimensions, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import type { Palette } from '@/shared/ui/theme/theme';
import { ChatPromptInput } from './chat-prompt-input';
import { styles } from './chat-view-styles';

type ComposerCardProps = {
  children: ReactNode;
  focused?: boolean;
  palette: Palette;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/** The bordered prompt card shared by the chat composer and the new-chat dock. */
export function ComposerCard({ children, focused = false, palette, style, testID }: ComposerCardProps) {
  return <View testID={testID} style={[styles.composerCard, {
    borderColor: focused ? palette.tint : palette.border, backgroundColor: palette.surface,
  }, style]}>{children}</View>;
}

type ComposerTextAreaProps = {
  editable: boolean;
  focusRequest: number;
  onBlur?: () => void;
  onChangeText: (value: string) => void;
  onFocus?: () => void;
  onSelectionChange: (selection: { start: number; end: number }) => void;
  placeholder: string;
  placeholderTextColor: string;
  style?: StyleProp<TextStyle>;
  tint: string;
  value: string;
};

/** Prompt input with the shared 32-90 dp growth and scroll-at-cap behavior. */
export function ComposerTextArea({
  editable, focusRequest, onBlur, onChangeText, onFocus, onSelectionChange,
  placeholder, placeholderTextColor, style, tint, value,
}: ComposerTextAreaProps) {
  const { fontScale } = useWindowDimensions();
  const scale = Math.max(1, fontScale);
  const minHeight = Math.round(32 * scale);
  const maxHeight = Math.round(90 * scale);
  const [height, setHeight] = useState(minHeight);
  const displayedHeight = value ? Math.min(maxHeight, Math.max(minHeight, height)) : minHeight;
  // iOS sizes the multiline input itself, but it can keep the last tall frame
  // after the draft is cleared (send, delete-all), so the empty state pins the
  // floor height with an explicit height instead of min/max bounds.
  const sizingStyle = Platform.OS === 'ios'
    ? value ? { minHeight, maxHeight } : { height: minHeight }
    : { height: displayedHeight };
  return <ChatPromptInput
    editable={editable}
    focusRequest={focusRequest}
    onBlur={onBlur}
    onChangeText={onChangeText}
    onContentSizeChange={Platform.OS === 'ios' ? undefined : (nextHeight) => {
      setHeight(Math.min(maxHeight, Math.max(minHeight, Math.ceil(nextHeight))));
    }}
    onFocus={onFocus}
    onSelectionChange={onSelectionChange}
    placeholder={placeholder}
    placeholderTextColor={placeholderTextColor}
    scrollEnabled={Platform.OS === 'ios' || displayedHeight >= maxHeight}
    style={[styles.composerTextArea, sizingStyle, { paddingTop: value ? 3 : (minHeight - 22 * scale) / 2 }, style]}
    tint={tint}
    value={value}
  />;
}
