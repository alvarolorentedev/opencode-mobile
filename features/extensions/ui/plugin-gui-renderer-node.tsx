import {
  createElement as h,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { PluginGuiError, type PluginGuiTheme } from '@/features/extensions/model/plugin-gui';
import { qrIconSvg } from '@/features/extensions/ui/plugin-gui-qr';
import { canvasPointerHandler, renderCanvasSvg } from '@/features/extensions/ui/plugin-gui-renderer-canvas';
import {
  boxStyle, isHandler, size, textStyle, textValue, token,
  type HandlerRef, type RenderNode, type SendEvent,
} from '@/features/extensions/ui/plugin-gui-renderer-style';

type NodeProps = { node: RenderNode; theme: PluginGuiTheme; send: SendEvent };

function eventHandler(
  props: Record<string, unknown>,
  keys: string[],
  send: SendEvent,
  build: (event: any) => Record<string, unknown>,
) {
  const key = keys.find((candidate) => isHandler(props[candidate]));
  if (!key) return undefined;
  const handler = props[key] as HandlerRef;
  return (event: any) => send(handler.__handler, build(event));
}

function FieldNode({ node, theme, send }: NodeProps) {
  const props = node.props ?? {};
  const multiline = Boolean(props.multiline);
  const element = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const value = typeof props.value === 'string' ? props.value : '';
  const lastValue = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const input = element.current;
    if (!input) return;
    // Uncontrolled updates only when the plugin value changes, so a background
    // refresh cannot overwrite a partially entered value or selection.
    if (lastValue.current !== value) {
      if (input.value !== value) input.value = value;
      lastValue.current = value;
    }
  }, [value]);
  const inputKey = ['onInput', 'onChange'].find((key) => isHandler(props[key]));
  const inputHandler = inputKey ? props[inputKey] as HandlerRef : undefined;
  const submit = props.onSubmit && isHandler(props.onSubmit) ? props.onSubmit as HandlerRef : undefined;
  const style: CSSProperties = {
    width: '100%',
    padding: '8px',
    borderRadius: '6px',
    border: `1px solid ${props.invalid ? '#dc4c4c' : theme.border}`,
    background: theme.background,
    color: theme.foreground,
    font: 'inherit',
    ...(props.mono ? { fontFamily: 'ui-monospace, monospace' } : {}),
  };
  const onInput = inputHandler
    ? (event: any) => send(inputHandler.__handler, { kind: 'change', text: event.currentTarget.value })
    : undefined;
  const onKeyDown = submit
    ? (event: any) => {
        if (event.key !== 'Enter' || (multiline && !event.metaKey && !event.ctrlKey)) return;
        if (multiline) event.preventDefault();
        send(submit.__handler, { kind: 'submit', text: event.currentTarget.value });
      }
    : undefined;
  return multiline
    ? <textarea
        ref={element as any}
        defaultValue={value}
        placeholder={typeof props.placeholder === 'string' ? props.placeholder : ''}
        disabled={Boolean(props.disabled)}
        readOnly={Boolean(props.readOnly)}
        onInput={onInput}
        onKeyDown={onKeyDown}
        style={style}
      />
    : <input
        ref={element as any}
        type={props.secure ? 'password' : 'text'}
        defaultValue={value}
        placeholder={typeof props.placeholder === 'string' ? props.placeholder : ''}
        disabled={Boolean(props.disabled)}
        readOnly={Boolean(props.readOnly)}
        onInput={onInput}
        onKeyDown={onKeyDown}
        style={style}
      />;
}

function SelectNode({ node, theme, send }: NodeProps) {
  const props = node.props ?? {};
  const element = useRef<HTMLSelectElement>(null);
  const value = typeof props.value === 'string' ? props.value : undefined;
  const lastValue = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const select = element.current;
    if (!select || value === undefined) return;
    if (lastValue.current !== value) {
      select.value = value;
      lastValue.current = value;
    }
  }, [value]);
  const options = Array.isArray(props.options) ? props.options : [];
  const onChangeHandler = isHandler(props.onChange) ? props.onChange as HandlerRef : undefined;
  const onChange = onChangeHandler
    ? (event: any) => send(onChangeHandler.__handler, { kind: 'change', value: event.currentTarget.value })
    : undefined;
  return <select
    ref={element}
    defaultValue={value}
    disabled={Boolean(props.disabled)}
    onChange={onChange}
    style={{
      padding: '7px', background: theme.background, color: theme.foreground,
      border: `1px solid ${theme.border}`,
    }}
  >
    {options.flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return [];
      const option = raw as { id?: unknown; value?: unknown; label?: unknown };
      const optionValue = typeof option.value === 'string' ? option.value : typeof option.id === 'string' ? option.id : undefined;
      if (optionValue === undefined) return [];
      return [<option key={optionValue} value={optionValue}>{typeof option.label === 'string' ? option.label : optionValue}</option>];
    })}
  </select>;
}

function SliderNode({ node, send }: NodeProps) {
  const props = node.props ?? {};
  const element = useRef<HTMLInputElement>(null);
  const value = String(Number(props.value) || 0);
  const lastValue = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const slider = element.current;
    if (!slider) return;
    if (lastValue.current !== value) {
      slider.value = value;
      lastValue.current = value;
    }
  }, [value]);
  const onChangeHandler = isHandler(props.onChange) ? props.onChange as HandlerRef : undefined;
  const onChange = onChangeHandler
    ? (event: any) => send(onChangeHandler.__handler, {
        kind: 'change', numberValue: Number(event.currentTarget.value) || 0, committed: true,
      })
    : undefined;
  return <input
    ref={element}
    type="range"
    min={String(Number(props.min) || 0)}
    max={String(Number(props.max) || 100)}
    step={String(Number(props.step) || 1)}
    defaultValue={value}
    disabled={Boolean(props.disabled)}
    onChange={onChange}
    style={{ width: '100%' }}
  />;
}

function renderChildren(node: RenderNode, theme: PluginGuiTheme, send: SendEvent, depth: number): ReactNode[] {
  const output: ReactNode[] = [];
  (node.children ?? []).forEach((child, index) => {
    if (typeof child === 'string' || typeof child === 'number') {
      output.push(h('span', { key: `t${index}` }, String(child)));
    } else if (child && typeof child === 'object') {
      output.push(renderNode(child as RenderNode, theme, send, depth + 1, `c${index}`));
    }
  });
  return output;
}

export function renderNode(
  node: RenderNode,
  theme: PluginGuiTheme,
  send: SendEvent,
  depth = 0,
  fallbackKey: string | number = 'root',
): ReactNode {
  if (depth > 128) throw new PluginGuiError('unsupported-component', 'The plugin UI tree is too deeply nested.');
  const kind = node.kind;
  const props = node.props ?? {};
  const key = typeof props.key === 'string' || typeof props.key === 'number' ? props.key : fallbackKey;
  const children = () => renderChildren(node, theme, send, depth);
  switch (kind) {
    case 'box':
    case 'row':
    case 'col':
    case 'frame': {
      const base: CSSProperties = {
        display: 'flex',
        flexDirection: kind === 'row' ? 'row' : 'column',
        minWidth: '0', minHeight: '0',
        ...(kind === 'frame' ? { boxSizing: 'border-box' } : {}),
      };
      const style = props.center
        ? { ...base, ...boxStyle({ ...props, center: true, w: props.w }, theme) }
        : { ...base, ...boxStyle(props, theme) };
      return h('div', { key, style }, ...children());
    }
    case 'fragment':
      return h('div', { key, style: { display: 'contents' } }, ...children());
    case 'spacer':
      return h('div', { key, style: { flex: '1 1 auto' } });
    case 'divider':
      return h('div', { key, style: { height: '1px', background: token(props.color, theme) ?? theme.border } });
    case 'text':
    case 'metric':
    case 'rich':
    case 'pill':
    case 'badge': {
      const style: CSSProperties = {
        ...boxStyle(props, theme),
        ...textStyle(props, theme),
        ...(!props.truncate && !props.noWrap && props.wrap !== false
          ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
          : {}),
        ...(kind === 'badge' || kind === 'pill' ? (() => {
          const variant = props.variant;
          const fill = variant === 'danger' ? 'status-danger' : variant === 'warning' ? 'status-warning'
            : variant === 'success' ? 'status-success' : variant === 'neutral' || variant === 'subtle' ? 'surface-2' : 'accent';
          return {
            display: 'inline-flex', padding: '2px 7px', borderRadius: '999px',
            background: token(fill, theme) ?? theme.tint, color: theme.background, fontSize: '11px',
          };
        })() : {}),
      };
      const text = node.text ?? textValue(props);
      return h('span', { key, style }, text, ...children());
    }
    case 'button':
    case 'iconButton': {
      const label = kind === 'iconButton'
        ? textValue(props, typeof props.label === 'string' ? props.label : '•')
        : textValue(props);
      const style: CSSProperties = {
        ...boxStyle({
          ...props, pad: props.pad ?? 8, radius: props.radius ?? 6,
          fill: props.variant === 'primary' ? 'accent' : props.fill ?? 'surface-1', w: props.w,
        }, theme),
        color: props.variant === 'primary' ? theme.background : theme.foreground,
        border: `1px solid ${theme.border}`,
        font: 'inherit',
        flexShrink: props.shrink ? 1 : 0,
      };
      const onClick = eventHandler(props, ['onPress', 'onClick'], send, () => ({ kind: 'press' }));
      return h('button', {
        key, type: 'button', disabled: Boolean(props.disabled || props.loading),
        onClick, style,
      }, props.loading ? `… ${label}`.trim() : label);
    }
    case 'field':
      return h(FieldNode, { key, node, theme, send });
    case 'switch':
    case 'checkbox':
    case 'radio': {
      const checked = Boolean(props.checked ?? props.value);
      const onClick = eventHandler(props, ['onChange', 'onPress'], send, () => ({ kind: 'change', checked: !checked }));
      return h('button', {
        key, type: 'button', role: kind === 'radio' ? 'radio' : 'checkbox', 'aria-checked': String(checked),
        onClick,
        style: { font: 'inherit', color: theme.foreground, background: 'transparent', border: '0' },
      }, `${checked ? '☑' : '☐'} ${textValue(props, '')}`.trim());
    }
    case 'progressBar': {
      const max = Number(props.max) || 100;
      const value = Number(props.value) || 0;
      const tone = props.tone === 'success' ? 'status-success' : props.tone === 'warning' ? 'status-warning'
        : props.tone === 'danger' ? 'status-danger' : 'accent';
      return h('div', {
        key, role: 'progressbar',
        style: {
          width: '100%', height: size(props.height) ?? '6px', background: theme.border,
          borderRadius: '999px', overflow: 'hidden',
        },
      }, h('div', {
        style: {
          width: props.indeterminate ? '35%' : `${Math.max(0, Math.min(100, (value / max) * 100))}%`,
          height: '100%', background: token(tone, theme) ?? theme.tint, borderRadius: '999px',
        },
      }));
    }
    case 'loader':
      return h('span', { key, 'aria-label': 'Loading' }, '…');
    case 'markdown':
      return h('div', {
        key,
        style: {
          ...boxStyle(props, theme), ...textStyle(props, theme),
          whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
        },
      }, node.text ?? (typeof props.source === 'string' ? props.source : ''));
    case 'code':
      return h('pre', {
        key,
        style: {
          ...boxStyle(props, theme), ...textStyle({ ...props, mono: true }, theme),
          whiteSpace: 'pre-wrap', overflow: 'auto', padding: '8px',
          background: theme.surface, borderRadius: '6px',
        },
      }, node.text ?? (typeof props.content === 'string' ? props.content : ''));
    case 'icon':
    case 'keybind': {
      const name = typeof props.name === 'string' ? props.name : '';
      if (kind === 'icon' && name.startsWith('qr:')) {
        const svg = qrIconSvg(decodeURIComponent(name.slice(3)));
        return h('div', {
          key,
          ...(svg ? { dangerouslySetInnerHTML: { __html: svg } } : {}),
          style: {
            display: 'inline-flex', width: size(props.size) ?? '100%', height: size(props.size) ?? '100%',
            color: token(props.color, theme) ?? theme.foreground,
          },
        }, ...(svg ? [] : ['QR']));
      }
      return h('span', {
        key,
        style: { fontSize: '12px', color: token(props.color, theme) ?? theme.foreground },
      }, node.text ?? textValue(props, name));
    }
    case 'image': {
      const src = typeof props.src === 'string' ? props.src : '';
      if (!src.startsWith('data:image/')) {
        throw new PluginGuiError('unsupported-component', 'Only embedded plugin images are supported by the mobile host.');
      }
      return h('img', {
        key, src, alt: typeof props.alt === 'string' ? props.alt : '',
        style: { maxWidth: '100%' },
      });
    }
    case 'canvas':
      return h('div', {
        key,
        onPointerDown: canvasPointerHandler(props, send),
        style: { position: 'relative', width: '100%' },
      }, renderCanvasSvg(node, theme), ...children());
    case 'tabs':
    case 'segmented': {
      const items = Array.isArray(props.items) ? props.items : [];
      const buttons = items.flatMap((raw) => {
        if (!raw || typeof raw !== 'object') return [];
        const item = raw as { id?: unknown; label?: unknown; badge?: unknown; disabled?: unknown };
        if (typeof item.id !== 'string') return [];
        const selected = item.id === props.value;
        const text = kind === 'segmented' && !props.showLabels
          ? (typeof item.label === 'string' ? item.label : item.id)
          : [typeof item.label === 'string' ? item.label : item.id, typeof item.badge === 'string' ? item.badge : ''].filter(Boolean).join(' ');
        const onClick = eventHandler(props, ['onChange'], send, () => ({ kind: 'change', value: item.id }));
        return [h('button', {
          key: item.id, type: 'button', disabled: Boolean(item.disabled), onClick,
          style: {
            font: 'inherit', padding: '6px 10px', borderRadius: '6px', border: `1px solid ${theme.border}`,
            background: selected ? theme.tint : 'transparent',
            color: selected ? theme.background : theme.foreground,
          },
        }, text)];
      });
      return h('div', { key, style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, ...buttons);
    }
    case 'select':
      return h(SelectNode, { key, node, theme, send });
    case 'collapsible': {
      const handler = isHandler(props.onToggle) ? props.onToggle : undefined;
      const summaryClick = handler
        ? (event: any) => { event.preventDefault(); send(handler.__handler, { kind: 'change', open: props.open !== true }); }
        : undefined;
      return h('details', { key, open: props.open === true, style: { width: '100%' } },
        h('summary', { onClick: summaryClick, style: { cursor: 'pointer' } }, textValue({ title: props.title }, 'Details')),
        ...children());
    }
    case 'virtualList':
      return h('div', {
        key,
        style: {
          display: 'flex', flexDirection: 'column', width: '100%',
          ...boxStyle({ ...props, h: props.h ?? 240, overflow: props.scrollY === false ? 'visible' : 'auto' }, theme),
          gap: `${Number(props.gap) || 0}px`,
        },
      }, ...children());
    case 'settingsList': {
      const title = typeof props.title === 'string' && props.title
        ? h('div', { style: { fontSize: '12px', fontWeight: 600, color: theme.foreground, opacity: 0.7 } }, props.title)
        : null;
      return h('div', {
        key,
        style: { display: 'flex', flexDirection: 'column', width: '100%', gap: '6px' },
      }, title, h('div', {
        style: {
          display: 'flex', flexDirection: 'column', borderRadius: '8px', overflow: 'hidden',
          border: `1px solid ${theme.border}`, background: theme.surface,
        },
      }, ...children()));
    }
    case 'settingsRow': {
      const body = h('div', {
        style: { display: 'flex', flexDirection: 'column', gap: '2px', flex: 1, minWidth: 0 },
      },
      h('div', { style: { fontSize: '13px', fontWeight: 600 } }, textValue({ text: props.title }, '')),
      typeof props.description === 'string' && props.description
        ? h('div', { style: { fontSize: '12px', color: theme.foreground, opacity: 0.6 } }, props.description)
        : null);
      return h('div', {
        key,
        style: {
          display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '10px',
          padding: '10px 12px', borderBottom: `1px solid ${theme.border}`,
        },
      }, body, ...children());
    }
    case 'table': {
      const columns = Array.isArray(props.columns) ? props.columns as { key?: string; title?: string }[] : [];
      const rows = Array.isArray(props.rows) ? props.rows as Record<string, unknown>[] : [];
      return h('table', {
        key,
        style: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      },
      h('thead', null, h('tr', null, ...columns.map((column, index) => h('th', {
        key: column.key ?? `c${index}`,
        style: { textAlign: 'left', padding: '6px', borderBottom: `1px solid ${theme.border}` },
      }, String(column.title ?? column.key ?? ''))))),
      h('tbody', null, ...rows.slice(0, 2000).map((row, rowIndex) => h('tr', { key: rowIndex },
        ...columns.map((column, index) => h('td', {
          key: column.key ?? `c${index}`,
          style: { padding: '6px', borderBottom: `1px solid ${theme.border}` },
        }, String(row[column.key ?? ''] ?? '')))))));
    }
    case 'slider':
      return h(SliderNode, { key, node, theme, send });
    default:
      throw new PluginGuiError(
        'unsupported-component',
        `The mobile host does not support the UI component "${kind}".`,
      );
  }
}

export function renderGuiTree(tree: unknown, theme: PluginGuiTheme, send: SendEvent): ReactNode {
  if (!tree || typeof tree !== 'object') return null;
  return renderNode(tree as RenderNode, theme, send);
}

export type { RenderNode };
