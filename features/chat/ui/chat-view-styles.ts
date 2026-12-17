import { StyleSheet } from 'react-native';

import { Fonts } from '@/shared/ui/theme/theme';

export const COMPOSER_ACTION_WIDTH = 40;

export const styles = StyleSheet.create({
  header: { elevation: 0 },
  headerTitle: { flexShrink: 1, fontFamily: Fonts.display, fontWeight: '700' },
  headerSessionAnchor: { alignItems: 'center', alignSelf: 'stretch', borderRadius: 10, flexDirection: 'row', gap: 8, justifyContent: 'center', marginRight: 8, minHeight: 48, paddingRight: 4 },
  headerSessionAnchorPressed: { opacity: 0.82 },
  pinnedActivity: { position: 'absolute', left: 0, right: 0, top: 0, zIndex: 2 },
  jumpToLatestWrap: { position: 'absolute', left: 0, right: 0, bottom: 12, alignItems: 'center', zIndex: 3 },
  scroll: { flex: 1 },
  content: { padding: 8, gap: 8, paddingBottom: 14 },
  transcriptItem: { marginBottom: 6 },
  transcriptItemFlat: { marginBottom: 2 },
  skeletonRow: { height: 14, borderRadius: 7, marginTop: 8 },
  skeletonUser: { alignSelf: 'flex-end' },
  skeletonAssistant: { alignSelf: 'flex-start' },
  noticeCard: { borderRadius: 20 },
  emptyCard: { borderRadius: 22 },
  emptyContent: { gap: 14 },
  emptyTitle: { fontFamily: Fonts.display, fontWeight: '700' },
  promptStack: { gap: 10 },
  promptCard: { borderWidth: 1, borderRadius: 18 },
  promptCardInner: { flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14 },
  composerCard: { borderWidth: 1, borderRadius: 24, paddingHorizontal: 6, paddingVertical: 4 },
  composerExpandedInput: { paddingHorizontal: 9, marginBottom: 4, zIndex: 1 },
  composerTextArea: {
    backgroundColor: 'transparent', borderWidth: 0, fontSize: 16, lineHeight: 22,
    paddingHorizontal: 0, paddingBottom: 0, fontFamily: Fonts.sans, includeFontPadding: false,
  },
  composerToolbar: { flexDirection: 'row', alignItems: 'center', minHeight: 48 },
  composerInputSpacer: { flex: 1, minWidth: 0 },
  // The icon buttons keep a 48 dp effective target through hitSlop while the
  // layout gives the model label the freed width.
  composerActionTarget: { width: COMPOSER_ACTION_WIDTH, minWidth: COMPOSER_ACTION_WIDTH, height: 48, minHeight: 48, padding: 0 },
  composerPrimaryGlyph: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  changesList: { paddingBottom: 12 },
  todoOverlay: { position: 'absolute', left: 12, right: 12, bottom: 12, zIndex: 2, borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  permissionInline: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  permissionInlineScroll: { maxHeight: 360 }
});

export const stylesClasses = {
  "composer": "px-3 pt-2 pb-2 gap-1",
  "conversationBanner": "border rounded-[18px] px-3.5 py-3 gap-2",
  "conversationBannerHeader": "flex-row justify-between gap-3 items-center",
  "attachmentRow": "flex-row flex-wrap gap-2 px-0.5",
  "shellBanner": "border rounded-[14px] px-3 py-2.25 gap-0.5",
  "voiceStatusRow": "px-0.5",
  "voiceStatusChip": "self-start",
  "headerMain": "flex-1 min-w-0 self-stretch justify-center pl-3",
  "headerCopy": "flex-1 min-w-0",
  "headerTitleRow": "flex-row items-center gap-1",
  "headerSessionTextWrap": "flex-1 min-w-0 justify-center",
  "headerActions": "flex-row items-center shrink-0",
  "usageProvider": "border rounded-[14px] gap-2 p-3",
  "usageRow": "items-center flex-row gap-3 justify-between",
  "contextProgress": "rounded-full h-2",
  "usageModel": "gap-1 pl-2",
  "screen": "flex-1",
  "chatArea": "flex-1 relative",
  "sendErrorCard": "mx-3 mb-3 rounded-[16px]",
  "sendErrorContent": "gap-2",
  "sendErrorActions": "flex-row justify-end gap-1",
  "changesNotice": "p-4 gap-2",
  "sessionPickerItemRow": "flex-row items-center gap-3 min-h-field px-3.5 py-3",
  "todoHeader": "min-h-target flex-row justify-between items-center py-1",
  "todoSummary": "flex-1",
  "permissionHeader": "flex-row items-center gap-2.5",
  "permissionCount": "ml-auto",
  "permissionScroll": "shrink min-h-0",
  "permissionDetails": "gap-2.5",
  "todoItemRow": "flex-row items-center gap-1 min-h-10",
  "todoStatusIcon": "m-0",
  "todoTextWrap": "flex-1",
  "transcriptContainer": "flex-1",
  "transcriptItem": "mb-1.5"
} as const;
