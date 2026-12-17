import { Button } from '@/shared/ui/button';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';

import { CatalogSelect, type CatalogOption } from '@/shared/ui/catalog-select';
import type { InteractionBlock } from '@/shared/ui/hooks/use-interaction-block';
export function WorkspaceSelect({ block, title, value, options, onChange, testID, disabled, compact, leadingIcon }: {
  block?: InteractionBlock; title: string; value?: string; options: CatalogOption[]; onChange: (value: string) => void; testID?: string; disabled?: boolean;
  compact?: boolean; leadingIcon?: string;
}) {
  return <CatalogSelect block={block} title={title} searchable selectedValue={value} options={options} onValueChange={onChange} disabled={disabled}
    renderTrigger={({ open, openState, selectedOption, disabled: blocked }) => {
      const label = selectedOption?.label ?? title;
      return <Button testID={testID} disabled={blocked} accessibilityLabel={`${title}: ${label}`}
        accessibilityState={{ expanded: openState }} onPress={open} variant={compact ? 'ghost' : 'outline'}
        className={cn(compact ? 'justify-start gap-1.5 px-1 web:has-[>svg]:px-1' : 'flex-row-reverse')}>
        {compact && leadingIcon ? <Icon name={leadingIcon} size={16} className="text-muted-foreground" /> : null}
        {compact ? <Text className="min-w-0 shrink" numberOfLines={1}>{label}</Text> : null}
        <Icon name="chevron-down" size={compact ? 14 : 20} className={cn(compact && 'text-muted-foreground')} />
        {!compact ? <Text>{label}</Text> : null}
      </Button>;
    }} />;
}
