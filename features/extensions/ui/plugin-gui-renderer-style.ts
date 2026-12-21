import type { CSSProperties } from 'react';
import type { PluginGuiTheme } from '@/features/extensions/model/plugin-gui';

export type HandlerRef = { __handler: number };
export type RenderNode = {
  kind: string;
  props: Record<string, unknown>;
  children: unknown[];
  text?: string;
};
export type SendEvent = (handler: number, event: Record<string, unknown>) => void;

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([0-9.,\s%]+\))$/i;
const SAFE_SIZE = /^(\d+(?:\.\d+)?(px|%|rem|em|vh|vw)|full|auto)$/i;

export function isHandler(value: unknown): value is HandlerRef {
  return Boolean(value && typeof value === 'object' && typeof (value as HandlerRef).__handler === 'number');
}

export function token(value: unknown, theme: PluginGuiTheme): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (SAFE_COLOR.test(value)) return value;
  switch (value) {
    case 'bg-base':
    case 'background':
      return theme.background;
    case 'surface-1':
    case 'surface-2':
    case 'surface':
      return theme.surface;
    case 'text':
    case 'text-strong':
      return theme.foreground;
    case 'text-weak':
    case 'text-muted':
      return `${theme.foreground}99`;
    case 'border':
    case 'border-weak':
      return theme.border;
    case 'accent':
    case 'primary':
    case 'status-info':
      return theme.tint;
    case 'status-danger':
    case 'danger':
      return '#dc4c4c';
    case 'status-success':
    case 'success':
      return '#2f9e63';
    case 'status-warning':
    case 'warning':
      return '#d99a2b';
    default:
      return undefined;
  }
}

export function size(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return `${value}px`;
  if (typeof value === 'string' && SAFE_SIZE.test(value)) {
    if (value === 'full') return '100%';
    if (value === 'auto') return 'auto';
    return value;
  }
  return undefined;
}

export function boxStyle(props: Record<string, unknown>, theme: PluginGuiTheme): CSSProperties {
  const style: CSSProperties = {};
  const width = size(props.w ?? props.width);
  const height = size(props.h ?? props.height);
  if (width) style.width = width;
  if (height) style.height = height;
  if (props.minW !== undefined) style.minWidth = size(props.minW) ?? '';
  if (props.minH !== undefined) style.minHeight = size(props.minH) ?? '';
  if (props.maxW !== undefined) style.maxWidth = size(props.maxW) ?? '';
  if (props.grow !== undefined) style.flexGrow = Number(props.grow) || 0;
  if (props.shrink !== undefined) style.flexShrink = Number(props.shrink) || 0;
  if (props.basis !== undefined) style.flexBasis = size(props.basis) ?? 'auto';
  const gap = size(props.gap);
  if (gap) style.gap = gap;
  const pad = size(props.pad);
  if (pad) style.padding = pad;
  const px = size(props.px);
  if (px) style.paddingLeft = style.paddingRight = px;
  const py = size(props.py);
  if (py) style.paddingTop = style.paddingBottom = py;
  const radius = size(props.radius);
  if (radius) style.borderRadius = radius;
  if (props.center) { style.alignItems = 'center'; style.justifyContent = 'center'; }
  if (props.scrollY) style.overflowY = 'auto';
  if (props.scrollX) style.overflowX = 'auto';
  const overflow = props.overflow;
  if (overflow === 'auto' || overflow === 'hidden' || overflow === 'scroll') style.overflow = overflow;
  if (props.position === 'relative' || props.position === 'absolute' || props.position === 'sticky') {
    style.position = props.position;
  }
  if (props.align !== undefined) style.alignItems = props.align as CSSProperties['alignItems'];
  if (props.justify !== undefined) style.justifyContent = props.justify as CSSProperties['justifyContent'];
  if (props.wrap === true) style.flexWrap = 'wrap';
  const fill = token(props.fill ?? props.bg, theme);
  if (fill) style.background = fill;
  const border = token(props.border, theme);
  if (border) style.border = `${Number(props.borderWidth) || 1}px solid ${border}`;
  if (props.opacity !== undefined) style.opacity = Math.max(0, Math.min(1, Number(props.opacity)));
  return style;
}

export function textStyle(props: Record<string, unknown>, theme: PluginGuiTheme): CSSProperties {
  const style: CSSProperties = {};
  const color = token(props.color, theme);
  if (color) style.color = color;
  const fontSize = size(props.size ?? props.fontSize);
  if (fontSize) style.fontSize = fontSize;
  if (props.weight !== undefined) style.fontWeight = String(props.weight);
  if (props.italic) style.fontStyle = 'italic';
  if (props.mono) style.fontFamily = 'ui-monospace, monospace';
  if (props.textAlign === 'left' || props.textAlign === 'center' || props.textAlign === 'right') {
    style.textAlign = props.textAlign;
  }
  if (props.selectable) style.userSelect = 'text';
  if (props.truncate || props.noWrap) { style.overflow = 'hidden'; style.whiteSpace = 'nowrap'; }
  if (props.truncate) style.textOverflow = 'ellipsis';
  if (props.wrap === true) { style.whiteSpace = 'pre-wrap'; style.overflowWrap = 'anywhere'; }
  return style;
}

export function textValue(props: Record<string, unknown>, fallback = '') {
  const value = props.text ?? props.label ?? props.title ?? props.content ?? props.value ?? fallback;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}
