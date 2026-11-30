import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { FlashList } from '@shopify/flash-list';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';

import { AttachmentPreview } from '@/features/sharing/index';
import { collectSessionMedia, sessionMediaImages, type SessionMediaItem } from '@/features/chat/model/session-media';
import { attachmentThumbnailUri } from '@/shared/platform/attachments';
import { formatRelativeTime, type SessionMessageRecord } from '@/shared/presentation/format';
import { usePalette } from '@/shared/ui/theme/use-palette';

type Props = {
  visible: boolean;
  title: string;
  messages: readonly SessionMessageRecord[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onClose: () => void;
};

// Media already present in the loaded transcript. Nothing here reads content:
// tiles render only when their bytes are already local, and a stored reference
// is resolved by the preview when the user opens it.
export function SessionMediaSheet({ visible, title, messages, hasOlder, loadingOlder, onLoadOlder, onClose }: Props) {
  const { t } = useTranslation();
  const items = useMemo(() => visible ? collectSessionMedia(messages) : [], [messages, visible]);
  const newestFirst = useMemo(() => [...items].reverse(), [items]);
  const images = useMemo(() => sessionMediaImages(items), [items]);
  const [selectedId, setSelectedId] = useState<string>();
  const selected = items.find((item) => item.id === selectedId);
  const imageIndex = selected ? images.findIndex((item) => item.id === selected.id) : -1;
  const origin = (item: SessionMediaItem) => t(item.role === 'user' ? 'chat:sessionMedia.fromYou' : 'chat:sessionMedia.fromAgent');

  return (
    <>
      <OverlaySheet visible={visible} title={title} testID="session-media-sheet" scrollable={false} onClose={onClose}>
        <View className={cn('flex-1 gap-3')}>
          {items.length === 0 ? (
            <Text className={cn('text-muted-foreground')} variant="description">{t('chat:sessionMedia.empty')}</Text>
          ) : (
            <FlashList
              data={newestFirst}
              keyExtractor={(item) => item.id}
              numColumns={3}
              style={{ flex: 1 }}
              renderItem={({ item }) => (
                <MediaTile
                  item={item}
                  label={`${item.attachment.filename || t('chat:composer.attachment')}, ${origin(item)}, ${formatRelativeTime(item.createdAt)}`}
                  onPress={() => setSelectedId(item.id)}
                />
              )}
            />
          )}
          {hasOlder ? (
            <Button disabled={loadingOlder} testID="session-media-load-earlier" variant="ghost" onPress={onLoadOlder}>
              {loadingOlder ? <Spinner size="small" /> : null}
              <Text>{t('chat:sessionMedia.loadEarlier')}</Text>
            </Button>
          ) : null}
          <Text className={cn('text-muted-foreground')} variant="label">
            {hasOlder ? t('chat:sessionMedia.historyHint') : t('chat:sessionMedia.onlyLoaded')}
          </Text>
        </View>
      </OverlaySheet>
      {selected ? (
        <AttachmentPreview
          key={selected.id}
          attachment={selected.attachment}
          position={imageIndex >= 0 ? { index: imageIndex, total: images.length } : undefined}
          onPrevious={imageIndex > 0 ? () => setSelectedId(images[imageIndex - 1]?.id) : undefined}
          onNext={imageIndex >= 0 && imageIndex < images.length - 1 ? () => setSelectedId(images[imageIndex + 1]?.id) : undefined}
          onClose={() => setSelectedId(undefined)}
        />
      ) : null}
    </>
  );
}

function MediaTile({ item, label, onPress }: { item: SessionMediaItem; label: string; onPress: () => void }) {
  const palette = usePalette();
  const thumbnail = item.kind === 'image' ? attachmentThumbnailUri(item.attachment) : undefined;
  return (
    <Pressable
      accessibilityLabel={item.attachment.filename || label}
      accessibilityRole="button"
      className={cn('m-0.5 flex-1 overflow-hidden rounded-[10px] border')}
      style={{ borderColor: palette.border, aspectRatio: 1 }}
      testID="session-media-tile"
      onPress={onPress}
    >
      {thumbnail ? (
        <Image contentFit="cover" recyclingKey={item.id} source={{ uri: thumbnail }} style={StyleSheet.absoluteFill} />
      ) : (
        <View className={cn('flex-1 items-center justify-center gap-1 px-2')} style={{ backgroundColor: palette.surfaceAlt }}>
          <Icon color={palette.muted} name={item.kind === 'image' ? 'image-outline' : item.kind === 'audio' ? 'file-music-outline' : 'video-outline'} size={26} />
          <Text className={cn('text-muted-foreground text-center')} numberOfLines={2} variant="label">
            {item.attachment.filename || item.kind}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
