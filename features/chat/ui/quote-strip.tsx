import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';
import { usePalette } from '@/shared/ui/theme/use-palette';

export function QuoteStrip({ quotes, onRemove, testID }: {
  quotes: PromptQuote[];
  onRemove?: (id: string) => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  if (!quotes.length) return null;
  return (
    <View testID={testID} className={cn(stylesClasses.stack)}>
      {quotes.map((quote) => (
        <View key={quote.id} className={cn(stylesClasses.quote, 'border-border bg-surface-alt')}>
          <Text numberOfLines={4} className={cn('text-muted-foreground')} variant="label">{quote.text}</Text>
          {quote.comment ? <Text numberOfLines={2} className={cn('text-muted-foreground')} variant="label">{quote.comment}</Text> : null}
          {onRemove ? (
            <Button
              testID={`quote-remove-${quote.id}`}
              accessibilityLabel={t('chat:quotes.remove')}
              onPress={() => onRemove(quote.id)}
              variant="ghost"
              size="icon"
              className={cn(stylesClasses.remove)}>
              <Icon name="close" size={16} color={palette.muted} />
            </Button>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const stylesClasses = {
  stack: 'gap-1',
  quote: 'border-l-2 rounded-[6px] px-2 py-1.5 flex-row items-start gap-1',
  remove: 'm-0',
} as const;
