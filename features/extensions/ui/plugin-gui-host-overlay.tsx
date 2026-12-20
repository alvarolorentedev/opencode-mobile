import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { pluginGuiUi, type PluginGuiToast } from '@/features/extensions/services/plugin-gui-ui';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { ModalSurface } from '@/shared/ui/portal';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';

function ToastCard({ toast }: { toast: PluginGuiToast }) {
  const { t } = useTranslation();
  const palette = usePalette();
  useEffect(() => {
    if (toast.persistent) return;
    const seconds = typeof toast.spec.duration === 'number' && toast.spec.duration > 0 ? Math.min(toast.spec.duration, 30) : 5;
    const timer = setTimeout(() => pluginGuiUi.dismissToast(toast.id), seconds * 1000);
    return () => clearTimeout(timer);
  }, [toast.id, toast.persistent, toast.spec.duration]);
  const accent = toast.spec.variant === 'error' ? palette.danger : toast.spec.variant === 'success' ? palette.success : palette.tint;
  return <View style={{ backgroundColor: palette.surface, borderColor: accent, borderWidth: 1, borderRadius: 10, padding: 12, gap: 6 }}>
    <Text variant="title">{toast.spec.title}</Text>
    {toast.spec.description ? <Text variant="description" className="text-muted-foreground">{toast.spec.description}</Text> : null}
    <View className="flex-row flex-wrap justify-end gap-2">
      {toast.actions.map((action, index) => <Button key={`${action.label}:${index}`} size="sm" variant={action.variant === 'secondary' ? 'outline' : 'default'}
        onPress={() => { pluginGuiUi.dismissToast(toast.id); action.onPress?.(); }}><Text>{action.label}</Text></Button>)}
      <Button size="sm" variant="ghost" onPress={() => pluginGuiUi.dismissToast(toast.id)}><Text>{t('common:actions.close')}</Text></Button>
    </View>
  </View>;
}

function DialogHost({ dialog }: { dialog: { id: string; spec: import('@/features/extensions/model/plugin-gui-host').PluginGuiDialogSpec } }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const [text, setText] = useState(dialog.spec.kind === 'prompt' ? dialog.spec.initial ?? '' : '');
  const [selected, setSelected] = useState<string | undefined>(dialog.spec.kind === 'select' ? dialog.spec.value : undefined);
  const { spec } = dialog;
  const close = (value: unknown) => pluginGuiUi.resolveDialog(dialog.id, value);
  const title = spec.title;
  const body = spec.body;
  return <ModalSurface visible transparent animationType="fade" onRequestClose={() => close(spec.kind === 'confirm' ? false : spec.kind === 'alert' ? undefined : null)} accessibilityLabel={title}>
    <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 }}>
      <View style={{ backgroundColor: palette.surface, borderRadius: 12, padding: 16, gap: 12 }}>
        <Text variant="heading">{title}</Text>
        {body ? <Text variant="description">{body}</Text> : null}
        {spec.kind === 'prompt' ? <Input value={text} onChangeText={setText} placeholder={spec.placeholder} secureTextEntry={spec.secret} autoFocus /> : null}
        {spec.kind === 'select' ? <ScrollView style={{ maxHeight: 320 }}>
          {spec.options.map((option) => {
            const active = selected === option.value;
            return <Pressable key={option.value} accessibilityRole="button" accessibilityState={{ selected: active }}
              onPress={() => setSelected(option.value)} style={{ padding: 10, borderRadius: 8, gap: 2, backgroundColor: active ? palette.surfaceAlt : 'transparent' }}>
              <Text variant="label">{option.label}</Text>
              {option.description ? <Text variant="description">{option.description}</Text> : null}
            </Pressable>;
          })}
        </ScrollView> : null}
        <View className="flex-row flex-wrap justify-end gap-2">
          {spec.kind === 'confirm' ? <Button variant="outline" onPress={() => close(false)}><Text>{spec.cancelLabel ?? t('common:actions.cancel')}</Text></Button> : null}
          {spec.kind === 'prompt' || spec.kind === 'select' ? <Button variant="outline" onPress={() => close(null)}><Text>{spec.kind === 'prompt' ? spec.cancelLabel ?? t('common:actions.cancel') : t('common:actions.cancel')}</Text></Button> : null}
          {spec.kind === 'confirm' ? <Button variant={spec.destructive ? 'destructive' : 'default'} onPress={() => close(true)}><Text>{spec.confirmLabel ?? t('common:actions.confirm')}</Text></Button> : null}
          {spec.kind === 'alert' ? <Button onPress={() => close(undefined)}><Text>{spec.okLabel ?? t('common:actions.ok')}</Text></Button> : null}
          {spec.kind === 'prompt' ? <Button onPress={() => close(text)}><Text>{spec.confirmLabel ?? t('common:actions.ok')}</Text></Button> : null}
          {spec.kind === 'select' ? <Button disabled={selected === undefined} onPress={() => close(selected ?? null)}><Text>{t('common:actions.confirm')}</Text></Button> : null}
        </View>
      </View>
    </View>
  </ModalSurface>;
}

export function PluginGuiHostOverlay() {
  const snapshot = useSyncExternalStore(pluginGuiUi.subscribe, pluginGuiUi.snapshot, pluginGuiUi.snapshot);
  useEffect(() => () => pluginGuiUi.cancelAllDialogs(), []);
  return <>
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 8, right: 8, bottom: 24, gap: 8, zIndex: 40 }}>
      {snapshot.toasts.map((toast) => <ToastCard key={toast.id} toast={toast} />)}
    </View>
    {snapshot.dialog ? <DialogHost key={snapshot.dialog.id} dialog={snapshot.dialog} /> : null}
  </>;
}
