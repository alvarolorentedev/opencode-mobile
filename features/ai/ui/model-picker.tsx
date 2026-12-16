import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Text as UiText } from '@/shared/ui/text';
import { cn } from '@/shared/ui/cn';
import { withAlpha } from '@/shared/ui/theme/color';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/shared/ui/input';
import { Keyboard, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';

import { useUpdateBlocker } from '@/features/updates/context';
import { NumericSlider } from '@/shared/ui/numeric-slider';
import { getModelVariantLabel } from '@/features/ai/model/model-variant-label';
import { renderProviderIcon } from '@/features/ai/ui/provider-icon';
import { Fonts } from '@/shared/ui/theme/theme';
import { usePalette } from '@/shared/ui/theme/use-palette';
import type { ModelOption } from '@/shared/contracts/model-options';

type ModelPickerProps = {
  disabled?: boolean;
  visible?: boolean;
  onVisibleChange?: (visible: boolean) => void;
  hideTrigger?: boolean;
  testID?: string;
  fallbackLabel?: string;
  inheritChoice?: { label: string; description: string; selected: boolean; onSelect: () => void };
  compact?: boolean;
  reasoningLabel?: string;
  selectedVariant?: string;
  models: ModelOption[];
  onSelect: (model: ModelOption, variant?: string) => void;
  recentModelIds?: string[];
  selectedModelId?: string;
  autoRoutingEnabled?: boolean;
  autoRoutingAvailable?: boolean;
  onAutoRoutingChange?: (enabled: boolean) => void;
};

function getSelectedModelLabel(models: ModelOption[], selectedModelId: string | undefined, fallback: string) {
  const selected = models.find((model) => model.id === selectedModelId);
  return selected ? `${selected.label} · ${selected.providerLabel}` : fallback;
}

export function ModelPicker({ visible: controlledVisible, onVisibleChange, hideTrigger = false, disabled = false, models, onSelect, recentModelIds, selectedModelId, compact = false, reasoningLabel, selectedVariant, autoRoutingEnabled = false, autoRoutingAvailable = false, onAutoRoutingChange, testID = 'chat-model-picker', fallbackLabel, inheritChoice }: ModelPickerProps) {
  const { t } = useTranslation();
  const palette = usePalette();
  const [internalVisible, setInternalVisible] = useState(false);
  const visible = controlledVisible ?? internalVisible;
  const setVisible = (value: boolean) => { setInternalVisible(value); onVisibleChange?.(value); };
  const [query, setQuery] = useState('');
  const [staged, setStagedState] = useState<{ modelId: string; variant?: string }>();
  // Dismissal can arrive through the dialog and the backdrop at once; the ref
  // makes the single commit idempotent.
  const stagedRef = useRef<{ modelId: string; variant?: string } | undefined>(undefined);
  const setStaged = (next: { modelId: string; variant?: string } | undefined) => {
    stagedRef.current = next;
    setStagedState(next);
  };
  useUpdateBlocker(visible);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matchingModels = useMemo(
    () => models.filter((model) => {
      if (!normalizedQuery) {
        return true;
      }

      return [model.label, model.modelID, model.providerLabel, model.providerID].some((value) => value.toLocaleLowerCase().includes(normalizedQuery));
    }),
    [models, normalizedQuery],
  );
  const providerGroups = useMemo(() => {
    const groups = new Map<string, { label: string; models: ModelOption[] }>();

    matchingModels.forEach((model) => {
      const group = groups.get(model.providerID);
      if (group) {
        group.models.push(model);
        return;
      }

      groups.set(model.providerID, { label: model.providerLabel, models: [model] });
    });

    return [...groups.entries()].map(([providerID, group]) => ({ providerID, ...group }));
  }, [matchingModels]);

  useEffect(() => {
    if (!visible) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the search when the picker closes.
      setQuery('');
    }
  }, [visible]);

  const close = () => {
    const next = stagedRef.current;
    setStaged(undefined);
    setVisible(false);
    if (!next) return;
    const model = models.find((candidate) => candidate.id === next.modelId);
    if (model && (model.id !== selectedModelId || next.variant !== selectedVariant)) {
      onSelect(model, next.variant);
    }
  };
  // Auto-routing and inheritance replace the staged choice instead of keeping it.
  const discardAndClose = () => {
    setStaged(undefined);
    setVisible(false);
  };
  const open = () => {
    setStaged(undefined);
    setVisible(true);
  };
  const selected = models.find((model) => model.id === selectedModelId);
  const stagedModel = staged?.modelId ? models.find((model) => model.id === staged.modelId) : undefined;
  const activeModel = stagedModel ?? selected;
  const activeModelId = activeModel?.id;
  const activeVariant = stagedModel ? staged?.variant : selectedVariant;
  const selectedModelLabel = autoRoutingEnabled
    ? t('chat:modelPicker.autoRouting')
    : inheritChoice?.selected ? inheritChoice.label : getSelectedModelLabel(models, selectedModelId, fallbackLabel || t('chat:modelPicker.selectModel'));
  const selectedTriggerLabel = autoRoutingEnabled
    ? t('chat:modelPicker.autoRouting')
    : inheritChoice?.selected ? inheritChoice.label : selected?.label || fallbackLabel || t('chat:modelPicker.selectModel');
  // Staging until dismissal keeps the slider on its local value instead of
  // chasing the session model's server round trip mid-drag.
  const variantIds = [undefined, ...(activeModel?.variants.map((variant) => variant.id) ?? [])];
  const showVariantPicker = !autoRoutingEnabled && variantIds.length > 1;
  const variantIndex = Math.max(0, variantIds.findIndex((variant) => variant === activeVariant));
  const recentModels = useMemo(() => (recentModelIds ?? [])
    .map((id) => models.find((model) => model.id === id))
    .filter((model): model is ModelOption => model !== undefined && model.id !== activeModelId)
    .slice(0, 3), [activeModelId, models, recentModelIds]);
  const sections = useMemo(() => [
    ...(!normalizedQuery && activeModel ? [{ key: 'selected', title: autoRoutingEnabled ? t('chat:modelPicker.defaultModel') : t('chat:modelPicker.selected'), providerID: undefined, data: [activeModel] }] : []),
    ...(!normalizedQuery && recentModels.length > 0 ? [{ key: 'recent', title: t('chat:modelPicker.recent'), providerID: undefined, data: recentModels }] : []),
    ...providerGroups.map((group) => ({ key: `provider:${group.providerID}`, title: group.label, providerID: group.providerID, data: group.models })),
  ], [autoRoutingEnabled, normalizedQuery, activeModel, recentModels, providerGroups, t]);
  const renderModelRow = (model: ModelOption, showProvider = false) => {
    const isSelected = model.id === activeModelId;
    return (
      <Pressable
        key={model.id}
        accessibilityRole="button"
        onPress={() => {
          if (model.id === activeModelId) return;
          setStaged(model.id === selectedModelId ? undefined : { modelId: model.id });
        }}
        style={({ pressed }) => [
          styles.option,
          { backgroundColor: isSelected ? palette.background : palette.surface, borderColor: isSelected ? palette.tint : palette.border },
          pressed && styles.pressed,
        ]}>
        <View className={cn(stylesClasses.optionText)}>
          <Text className={cn("text-foreground")} style={[styles.optionLabel]}>{model.label}</Text>
          <Text className={cn("text-muted-foreground")} style={[styles.optionDescription]}>
            {showProvider ? `${model.providerLabel} · ${model.modelID}` : model.modelID}
            {model.supportsReasoning ? t('chat:modelPicker.reasoningSupported') : t('chat:modelPicker.standardModel')}
          </Text>
        </View>
        {isSelected ? <MaterialCommunityIcons name="check" size={20} color={palette.text} /> : null}
      </Pressable>
    );
  };

  return (
    <>
      {hideTrigger ? null : compact ? (
        <Pressable
          testID={`${testID}-trigger`}
          accessibilityRole="button"
          accessibilityLabel={`${selectedModelLabel}${reasoningLabel ? ` · ${reasoningLabel}` : ''}`}
          accessibilityState={{ disabled: disabled || (models.length === 0 && !inheritChoice) }}
          disabled={disabled || (models.length === 0 && !inheritChoice)}
          onPress={() => { Keyboard.dismiss(); open(); }}
          style={({ pressed }) => [styles.summary, { opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }]}>
          <Text maxFontSizeMultiplier={1.5} numberOfLines={1} className={cn("text-foreground")} style={[styles.summaryModel]}>{selectedTriggerLabel}</Text>
          {reasoningLabel ? <Text maxFontSizeMultiplier={1.5} numberOfLines={1} className={cn("text-foreground")} style={[styles.summaryReasoning]}>{reasoningLabel}</Text> : null}
        </Pressable>
      ) : (
        <Button variant={visible ? 'secondary' : 'outline'} disabled={disabled || (models.length === 0 && !inheritChoice)}
          onPress={open} className={cn('flex-1 min-w-0')}
          testID={`${testID}-trigger`} accessibilityLabel={selectedModelLabel}>
          {renderProviderIcon(selected?.providerID, 16, palette.text)}
          <UiText numberOfLines={1} maxFontSizeMultiplier={1.5}>{selectedModelLabel}</UiText>
        </Button>
      )}
      <OverlaySheet visible={visible} title={t('chat:modelPicker.chooseModel')} onClose={close} testID={testID} scrollable={false}>
              {inheritChoice ? <Pressable accessibilityRole="radio" accessibilityState={{ checked: inheritChoice.selected }}
                onPress={() => { discardAndClose(); inheritChoice.onSelect(); }} className="min-h-row flex-row items-center gap-3 rounded-control border border-border bg-background p-3 m-3">
                <View className="flex-1 gap-1"><UiText>{inheritChoice.label}</UiText><UiText variant="description" className="text-muted-foreground">{inheritChoice.description}</UiText></View>
                {inheritChoice.selected ? <MaterialCommunityIcons name="check" size={20} color={palette.text} /> : null}
              </Pressable> : null}
              {onAutoRoutingChange ? (
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: autoRoutingEnabled, disabled: !autoRoutingAvailable }}
                  disabled={!autoRoutingAvailable}
                  onPress={() => {
                    if (!autoRoutingAvailable) return;
                    discardAndClose();
                    onAutoRoutingChange(!autoRoutingEnabled);
                  }}
                  testID="chat-model-auto-routing"
                  style={({ pressed }) => [
                    styles.autoRoutingRow,
                    {
                      backgroundColor: autoRoutingEnabled ? withAlpha(palette.tint, 0x12 / 255) : palette.background,
                      borderColor: autoRoutingEnabled ? palette.tint : palette.border,
                      opacity: autoRoutingAvailable ? (pressed ? 0.82 : 1) : 0.5,
                    },
                  ]}>
                  <View className={cn(stylesClasses.autoRoutingText)}>
                    <Text className={cn("text-foreground")} style={[styles.autoRoutingTitle]}>{t('chat:modelPicker.autoRouting')}</Text>
                    <Text className={cn("text-muted-foreground")} style={[styles.autoRoutingDescription]}>
                      {autoRoutingAvailable ? t('chat:modelPicker.autoRoutingDescription') : t('chat:modelPicker.autoRoutingUnavailable')}
                    </Text>
                  </View>
                  <MaterialCommunityIcons
                    name={autoRoutingEnabled ? 'check-circle-outline' : 'circle-outline'}
                    size={22}
                    color={autoRoutingEnabled ? palette.text : palette.muted}
                  />
                </Pressable>
              ) : null}
              {showVariantPicker ? (
                <View className={cn("px-4 pt-3")}>
                  <NumericSlider
                    label={t('chat:composer.reasoning')}
                    minimum={0}
                    maximum={variantIds.length - 1}
                    step={1}
                    value={variantIndex}
                    valueLabel={getModelVariantLabel(activeVariant, t)}
                    onValueChange={(index) => {
                      if (activeModel) setStaged({ modelId: activeModel.id, variant: variantIds[index] });
                    }}
                    palette={palette}
                  />
                </View>
              ) : null}
              <View className={cn(stylesClasses.searchShell, "bg-background border-border")}>
                <MaterialCommunityIcons name="magnify" size={20} color={palette.muted} />
                <Input
                  autoCapitalize="none"
                  autoCorrect={false}
                  clearButtonMode="while-editing"
                  cursorColor={palette.tint}
                  placeholder={t('chat:modelPicker.searchPlaceholder')} accessibilityLabel={t('chat:modelPicker.searchPlaceholder')}
                  placeholderTextColor={palette.muted}
                  selectionColor={palette.tint}
                  className="border-0 shadow-none bg-transparent dark:bg-transparent px-0 py-0" style={styles.searchInput}
                  testID={`${testID}-search`}
                  value={query}
                  onChangeText={setQuery}
                />
              </View>
              <SectionList
                contentContainerStyle={styles.list}
                keyboardShouldPersistTaps="always"
                className={cn(stylesClasses.results)}
                sections={sections}
                keyExtractor={(model) => model.id}
                initialNumToRender={12}
                maxToRenderPerBatch={12}
                windowSize={5}
                stickySectionHeadersEnabled={false}
                renderItem={({ item, section }) => renderModelRow(item, !section.providerID)}
                renderSectionHeader={({ section }) => section.providerID ? (
                    <View className={cn(stylesClasses.groupHeader)}>
                      <View className={cn(stylesClasses.groupIcon)} style={[{ backgroundColor: withAlpha(palette.tint, 0x14 / 255) }]}>
                        {renderProviderIcon(section.providerID, 18, palette.text)}
                      </View>
                      <Text className={cn("text-foreground")} style={[styles.groupTitle]}>{section.title}</Text>
                    </View>
                ) : <Text className={cn("text-muted-foreground")} style={[styles.sectionTitle]}>{section.title}</Text>}
                ListEmptyComponent={(
                  <View className={cn(stylesClasses.empty)}>
                    <Text className={cn("text-foreground")} style={[styles.emptyTitle]}>{t('chat:modelPicker.noMatchingModels')}</Text>
                    <Text className={cn("text-muted-foreground")} style={[styles.emptyBody]}>{t('chat:modelPicker.emptyHint')}</Text>
                  </View>
                )}
              />
      </OverlaySheet>
    </>
  );
}

const styles = StyleSheet.create({
  summary: { justifyContent: 'center', alignItems: 'flex-end', minHeight: 44, gap: 0, paddingHorizontal: 4 },
  summaryModel: { maxWidth: '100%', fontFamily: Fonts.sans, fontSize: 13, fontWeight: '600' },
  summaryReasoning: { fontFamily: Fonts.sans, fontSize: 11, fontWeight: '600' },
  autoRoutingRow: { alignItems: 'center', borderRadius: 14, borderWidth: 1, flexDirection: 'row', gap: 12, marginHorizontal: 12, marginTop: 12, paddingHorizontal: 14, paddingVertical: 10 },
  autoRoutingTitle: { fontFamily: Fonts.sans, fontSize: 15, fontWeight: '700' },
  autoRoutingDescription: { fontFamily: Fonts.sans, fontSize: 12 },
  searchInput: { backgroundColor: 'transparent', borderWidth: 0, flex: 1, fontFamily: Fonts.sans, fontSize: 16, minHeight: 46, paddingVertical: 0 },
  list: { padding: 12, paddingBottom: 28 },
  sectionTitle: { fontFamily: Fonts.sans, fontSize: 12, fontWeight: '700', letterSpacing: 0.8, paddingHorizontal: 2, paddingVertical: 8, textTransform: 'uppercase' },
  groupTitle: { fontFamily: Fonts.sans, fontSize: 16, fontWeight: '700' },
  option: { alignItems: 'center', borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 12, marginBottom: 8, minHeight: 62, paddingHorizontal: 14, paddingVertical: 12 },
  optionLabel: { fontFamily: Fonts.sans, fontSize: 16, fontWeight: '600' },
  optionDescription: { fontFamily: Fonts.sans, fontSize: 13 },
  emptyTitle: { fontFamily: Fonts.sans, fontSize: 16, fontWeight: '700' },
  emptyBody: { fontFamily: Fonts.sans, fontSize: 14 },
  pressed: { opacity: 0.82 }
});

const stylesClasses = {
  "optionText": "flex-1 gap-0.75 min-w-0",
  "autoRoutingText": "flex-1 gap-0.5",
  "searchShell": "items-center rounded-[14px] border flex-row gap-2 m-3 px-3",
  "results": "flex-1",
  "groupHeader": "items-center flex-row gap-2 px-0.5 py-2",
  "groupIcon": "items-center rounded-full h-7.5 justify-center w-7.5",
  "empty": "items-center gap-1 py-8"
} as const;
