import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';

import { mediaGalleryColumns } from '@/features/chat/model/media-gallery-columns';
import { AttachmentPreview } from '@/features/sharing/index';
import { chunkSessionMedia, collectSessionMedia, groupSessionMediaByMonth, sessionMediaImages, type SessionMediaItem } from '@/features/chat/model/session-media';
import { attachmentThumbnailUri } from '@/shared/platform/attachments';
import { formatMessageTime, type SessionMessageRecord } from '@/shared/presentation/format';
import { usePalette } from '@/shared/ui/theme/use-palette';

const MAX_EMPTY_HISTORY_LOADS = 3;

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
  const { t, i18n } = useTranslation();
  const [galleryWidth, setGalleryWidth] = useState(344);
  const columns = mediaGalleryColumns(galleryWidth);
  const tileWidth = (galleryWidth - 8 * (columns - 1)) / columns;
  const items = useMemo(() => visible ? collectSessionMedia(messages) : [], [messages, visible]);
  const newestFirst = useMemo(() => [...items].reverse(), [items]);
  const images = useMemo(() => sessionMediaImages(items), [items]);
  const sections = useMemo(() => groupSessionMediaByMonth(newestFirst, new Date(), i18n.resolvedLanguage || i18n.language)
    .map((month) => ({ title: month.label ?? t('chat:sessionMedia.unknownDate'), data: chunkSessionMedia(month.items, columns) })), [columns, i18n.language, i18n.resolvedLanguage, newestFirst, t]);
  const [selectedId, setSelectedId] = useState<string>();
  const [emptyLoads, setEmptyLoads] = useState(0);
  const previousCount = useRef(items.length);
  useEffect(() => {
    if (items.length > previousCount.current) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- newly discovered media resets the bounded history-search budget.
      setEmptyLoads(0);
    }
    previousCount.current = items.length;
  }, [items.length]);
  const selected = items.find((item) => item.id === selectedId);
  const imageIndex = selected ? images.findIndex((item) => item.id === selected.id) : -1;
  const origin = (item: SessionMediaItem) => t(item.role === 'user' ? 'chat:sessionMedia.fromYou' : 'chat:sessionMedia.fromAgent');
  const historyLimited = emptyLoads >= MAX_EMPTY_HISTORY_LOADS;

  return (
    <>
      <OverlaySheet visible={visible && !selected} fullScreen title={title} testID="session-media-sheet" scrollable={false} onClose={onClose}>
        <View className={cn('flex-1 gap-3')} onLayout={(event) => { if (event.nativeEvent.layout.width > 0) setGalleryWidth(event.nativeEvent.layout.width); }}>
          {items.length === 0 ? (
            <Text className={cn('text-muted-foreground')} variant="description">{t('chat:sessionMedia.empty')}</Text>
          ) : (
            <SectionList
              sections={sections}
              stickySectionHeadersEnabled
              keyExtractor={(row, index) => row.map((item) => item.id).join('|') || `empty-${index}`}
              style={{ flex: 1 }}
              renderSectionHeader={({ section }) => <Text className={cn('text-foreground px-1 py-2')} variant="title">{section.title}</Text>}
              renderItem={({ item: row }) => (
                <View className={cn('flex-row gap-2')}>
                  {row.map((item) => (
                    <MediaTile
                      key={item.id}
                      item={item}
                      width={tileWidth}
                      origin={origin(item)}
                      fallbackName={t('chat:composer.attachment')}
                      timestamp={formatMessageTime(item.createdAt)}
                      onPress={() => setSelectedId(item.id)}
                    />
                  ))}
                </View>
              )}
            />
          )}
          {hasOlder ? (
            <Button disabled={loadingOlder || historyLimited} testID="session-media-load-earlier" variant="ghost" onPress={() => {
              if (loadingOlder || historyLimited) return;
              setEmptyLoads((count) => count + 1);
              onLoadOlder();
            }}>
              {loadingOlder ? <Spinner size="small" /> : null}
              <Text>{t('chat:sessionMedia.loadEarlier')}</Text>
            </Button>
          ) : null}
          <Text className={cn('text-muted-foreground')} variant="label">
            {historyLimited ? t('chat:sessionMedia.historyLimit') : hasOlder ? t('chat:sessionMedia.historyHint') : t('chat:sessionMedia.onlyLoaded')}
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

function MediaTile({ item, width, origin, fallbackName, timestamp, onPress }: { item: SessionMediaItem; width: number; origin: string; fallbackName: string; timestamp: string; onPress: () => void }) {
  const palette = usePalette();
  const thumbnail = item.kind === 'image' ? attachmentThumbnailUri(item.attachment) : undefined;
  const filename = item.attachment.filename || fallbackName;
  return (
    <View className={cn('gap-1')} style={{ width }}>
      <Pressable
        accessibilityLabel={`${filename}, ${origin}, ${timestamp}`}
        accessibilityRole="button"
        className={cn('overflow-hidden rounded-[10px] border')}
        style={{ borderColor: palette.border, aspectRatio: 1 }}
        testID="session-media-tile"
        onPress={onPress}
      >
        {thumbnail ? (
          <Image contentFit="cover" recyclingKey={item.id} source={{ uri: thumbnail }} style={StyleSheet.absoluteFill} />
        ) : (
          <View className={cn('flex-1 items-center justify-center px-2')} style={{ backgroundColor: palette.surfaceAlt }}>
            <Icon color={palette.muted} name={item.kind === 'image' ? 'image-outline' : item.kind === 'audio' ? 'file-music-outline' : 'video-outline'} size={26} />
          </View>
        )}
      </Pressable>
      <Text className={cn('text-foreground')} numberOfLines={1} variant="label">{filename}</Text>
      <Text className={cn('text-muted-foreground')} numberOfLines={1} variant="label">{origin} · {timestamp}</Text>
    </View>
  );
}
