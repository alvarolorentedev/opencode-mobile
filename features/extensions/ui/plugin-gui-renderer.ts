import { PluginGuiError, type PluginGuiTheme } from '@/features/extensions/model/plugin-gui';
import { qrIconSvg } from '@/features/extensions/ui/plugin-gui-qr';
import { renderCanvas } from '@/features/extensions/ui/plugin-gui-renderer-canvas';
import {
  boxStyle, isHandler, size, textStyle, textValue, token,
  type HandlerRef, type RenderNode, type SendEvent,
} from '@/features/extensions/ui/plugin-gui-renderer-style';

function bind(
  element: HTMLElement,
  type: string,
  props: Record<string, unknown>,
  keys: string[],
  send: SendEvent,
  build: (event: Event) => Record<string, unknown>,
) {
  const key = keys.find((candidate) => isHandler(props[candidate]));
  if (!key) return;
  const handler = props[key] as HandlerRef;
  element.addEventListener(type, (event) => {
    send(handler.__handler, build(event));
  });
}

function children(
  element: HTMLElement,
  node: RenderNode,
  theme: PluginGuiTheme,
  send: SendEvent,
  depth: number,
) {
  for (const child of node.children) {
    if (typeof child === 'string' || typeof child === 'number') {
      const text = document.createElement('span');
      text.textContent = String(child);
      element.appendChild(text);
    } else if (child && typeof child === 'object') {
      element.appendChild(renderNode(child as RenderNode, theme, send, depth + 1));
    }
  }
}

function renderNode(node: RenderNode, theme: PluginGuiTheme, send: SendEvent, depth = 0): HTMLElement {
  if (depth > 128) throw new PluginGuiError('unsupported-component', 'The plugin UI tree is too deeply nested.');
  const { kind, props } = node;
  let element: HTMLElement;
  switch (kind) {
    case 'box':
    case 'row':
    case 'col':
    case 'frame': {
      element = document.createElement('div');
      element.style.display = 'flex';
      element.style.flexDirection = kind === 'row' ? 'row' : 'column';
      element.style.minWidth = '0';
      element.style.minHeight = '0';
      if (kind === 'frame') element.style.boxSizing = 'border-box';
      if (props.center) boxStyle(element, { ...props, center: true, w: props.w }, theme);
      else boxStyle(element, props, theme);
      children(element, node, theme, send, depth);
      break;
    }
    case 'fragment': {
      element = document.createElement('div');
      element.style.display = 'contents';
      children(element, node, theme, send, depth);
      break;
    }
    case 'spacer':
      element = document.createElement('div');
      element.style.flex = '1 1 auto';
      break;
    case 'divider':
      element = document.createElement('div');
      element.style.height = '1px';
      element.style.background = token(props.color, theme) ?? theme.border;
      break;
    case 'text':
    case 'metric':
    case 'rich':
    case 'pill':
    case 'badge': {
      element = document.createElement('span');
      boxStyle(element, props, theme);
      textStyle(element, props, theme);
      if (!props.truncate && !props.noWrap && props.wrap !== false) {
        element.style.whiteSpace = 'pre-wrap';
        element.style.overflowWrap = 'anywhere';
      }
      if (kind === 'badge' || kind === 'pill') {
        element.style.display = 'inline-flex';
        element.style.padding = '2px 7px';
        element.style.borderRadius = '999px';
        const variant = props.variant;
        const fill = variant === 'danger' ? 'status-danger' : variant === 'warning' ? 'status-warning' : variant === 'success' ? 'status-success' : variant === 'neutral' || variant === 'subtle' ? 'surface-2' : 'accent';
        element.style.background = token(fill, theme) ?? theme.tint;
        element.style.color = theme.background;
        element.style.fontSize = '11px';
      }
      element.textContent = node.text ?? textValue(props);
      children(element, node, theme, send, depth);
      break;
    }
    case 'button':
    case 'iconButton': {
      const button = document.createElement('button');
      button.type = 'button';
      const label = kind === 'iconButton' ? textValue(props, typeof props.label === 'string' ? props.label : '•') : textValue(props);
      button.textContent = props.loading ? `… ${label}`.trim() : label;
      button.disabled = Boolean(props.disabled || props.loading);
      boxStyle(button, { ...props, pad: props.pad ?? 8, radius: props.radius ?? 6, fill: props.variant === 'primary' ? 'accent' : props.fill ?? 'surface-1', w: props.w }, theme);
      button.style.color = props.variant === 'primary' ? theme.background : theme.foreground;
      button.style.border = `1px solid ${theme.border}`;
      button.style.font = 'inherit';
      button.style.flexShrink = props.shrink ? '1' : '0';
      bind(button, 'click', props, ['onPress', 'onClick'], send, () => ({ kind: 'press' }));
      element = button;
      break;
    }
    case 'field': {
      const multiline = Boolean(props.multiline);
      element = document.createElement(multiline ? 'textarea' : 'input') as HTMLElement;
      const input = element as HTMLInputElement & HTMLTextAreaElement;
      if (!multiline) input.type = props.secure ? 'password' : 'text';
      input.value = typeof props.value === 'string' ? props.value : '';
      input.placeholder = typeof props.placeholder === 'string' ? props.placeholder : '';
      input.disabled = Boolean(props.disabled);
      input.readOnly = Boolean(props.readOnly);
      if (props.mono) input.style.fontFamily = 'ui-monospace, monospace';
      input.style.width = '100%';
      input.style.padding = '8px';
      input.style.borderRadius = '6px';
      input.style.border = `1px solid ${props.invalid ? '#dc4c4c' : theme.border}`;
      input.style.background = theme.background;
      input.style.color = theme.foreground;
      input.style.font = 'inherit';
      bind(element, 'input', props, ['onInput', 'onChange'], send, () => ({ kind: 'change', text: input.value }));
      bind(element, 'keydown', props, ['onSubmit'], send, (event) => {
        const keyboard = event as KeyboardEvent;
        if (keyboard.key !== 'Enter' || (multiline && !keyboard.metaKey && !keyboard.ctrlKey)) return { kind: 'noop' };
        if (multiline) keyboard.preventDefault();
        return { kind: 'submit', text: input.value };
      });
      break;
    }
    case 'switch':
    case 'checkbox':
    case 'radio': {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.setAttribute('role', kind === 'radio' ? 'radio' : 'checkbox');
      const checked = Boolean(props.checked ?? props.value);
      toggle.setAttribute('aria-checked', String(checked));
      toggle.textContent = `${checked ? '☑' : '☐'} ${textValue(props, '')}`.trim();
      toggle.style.font = 'inherit';
      toggle.style.color = theme.foreground;
      toggle.style.background = 'transparent';
      toggle.style.border = '0';
      bind(toggle, 'click', props, ['onChange', 'onPress'], send, () => ({ kind: 'change', checked: !checked }));
      element = toggle;
      break;
    }
    case 'progressBar': {
      element = document.createElement('div');
      element.setAttribute('role', 'progressbar');
      element.style.width = '100%';
      element.style.height = size(props.height) ?? '6px';
      element.style.background = theme.border;
      element.style.borderRadius = '999px';
      element.style.overflow = 'hidden';
      const fill = document.createElement('div');
      const max = Number(props.max) || 100;
      const value = Number(props.value) || 0;
      fill.style.width = props.indeterminate ? '35%' : `${Math.max(0, Math.min(100, (value / max) * 100))}%`;
      fill.style.height = '100%';
      const tone = props.tone === 'success' ? 'status-success' : props.tone === 'warning' ? 'status-warning' : props.tone === 'danger' ? 'status-danger' : 'accent';
      fill.style.background = token(tone, theme) ?? theme.tint;
      fill.style.borderRadius = '999px';
      element.appendChild(fill);
      break;
    }
    case 'loader': {
      element = document.createElement('span');
      element.textContent = '…';
      element.setAttribute('aria-label', 'Loading');
      break;
    }
    case 'markdown': {
      element = document.createElement('div');
      boxStyle(element, props, theme);
      textStyle(element, props, theme);
      element.style.whiteSpace = 'pre-wrap';
      element.style.overflowWrap = 'anywhere';
      element.textContent = node.text ?? (typeof props.source === 'string' ? props.source : '');
      break;
    }
    case 'code': {
      element = document.createElement('pre');
      boxStyle(element, props, theme);
      textStyle(element, { ...props, mono: true }, theme);
      element.style.whiteSpace = 'pre-wrap';
      element.style.overflow = 'auto';
      element.style.padding = '8px';
      element.style.background = theme.surface;
      element.style.borderRadius = '6px';
      element.textContent = node.text ?? (typeof props.content === 'string' ? props.content : '');
      break;
    }
    case 'icon':
    case 'keybind': {
      const name = typeof props.name === 'string' ? props.name : '';
      if (kind === 'icon' && name.startsWith('qr:')) {
        const svg = qrIconSvg(decodeURIComponent(name.slice(3)));
        element = document.createElement('div');
        element.style.display = 'inline-flex';
        element.style.width = size(props.size) ?? '100%';
        element.style.height = size(props.size) ?? '100%';
        element.style.color = token(props.color, theme) ?? theme.foreground;
        if (svg) element.innerHTML = svg;
        else element.textContent = 'QR';
        break;
      }
      element = document.createElement('span');
      element.textContent = node.text ?? textValue(props, name);
      element.style.fontSize = '12px';
      element.style.color = token(props.color, theme) ?? theme.foreground;
      break;
    }
    case 'image': {
      const src = typeof props.src === 'string' ? props.src : '';
      if (!src.startsWith('data:image/')) {
        throw new PluginGuiError('unsupported-component', 'Only embedded plugin images are supported by the mobile host.');
      }
      const image = document.createElement('img');
      image.src = src;
      image.alt = typeof props.alt === 'string' ? props.alt : '';
      image.style.maxWidth = '100%';
      element = image;
      break;
    }
    case 'canvas':
      element = renderCanvas(node, theme, send, (target, child, activeTheme, activeSend, depth) => children(target, child, activeTheme, activeSend, depth));
      break;
    case 'tabs':
    case 'segmented': {
      element = document.createElement('div');
      element.style.display = 'flex';
      element.style.gap = '6px';
      element.style.flexWrap = 'wrap';
      const items = Array.isArray(props.items) ? props.items : [];
      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as { id?: unknown; label?: unknown; icon?: unknown; badge?: unknown; disabled?: unknown };
        if (typeof item.id !== 'string') continue;
        const button = document.createElement('button');
        button.type = 'button';
        const selected = item.id === props.value;
        const text = kind === 'segmented' && !props.showLabels
          ? (typeof item.label === 'string' ? item.label : item.id)
          : [typeof item.label === 'string' ? item.label : item.id, typeof item.badge === 'string' ? item.badge : ''].filter(Boolean).join(' ');
        button.textContent = text;
        button.disabled = Boolean(item.disabled);
        button.style.font = 'inherit';
        button.style.padding = '6px 10px';
        button.style.borderRadius = '6px';
        button.style.border = `1px solid ${theme.border}`;
        button.style.background = selected ? theme.tint : 'transparent';
        button.style.color = selected ? theme.background : theme.foreground;
        bind(button, 'click', props, ['onChange'], send, () => ({ kind: 'change', value: item.id }));
        element.appendChild(button);
      }
      break;
    }
    case 'select': {
      element = document.createElement('select');
      const select = element as HTMLSelectElement;
      select.style.padding = '7px';
      select.style.background = theme.background;
      select.style.color = theme.foreground;
      select.style.border = `1px solid ${theme.border}`;
      select.disabled = Boolean(props.disabled);
      const options = Array.isArray(props.options) ? props.options : [];
      for (const raw of options) {
        if (!raw || typeof raw !== 'object') continue;
        const option = raw as { id?: unknown; value?: unknown; label?: unknown };
        const value = typeof option.value === 'string' ? option.value : typeof option.id === 'string' ? option.id : undefined;
        if (value === undefined) continue;
        const node = document.createElement('option');
        node.value = value;
        node.textContent = typeof option.label === 'string' ? option.label : value;
        if (props.value === value) node.selected = true;
        select.appendChild(node);
      }
      bind(element, 'change', props, ['onChange'], send, () => ({ kind: 'change', value: select.value }));
      break;
    }
    case 'collapsible': {
      const details = document.createElement('details');
      details.open = props.open === true;
      details.style.width = '100%';
      const summary = document.createElement('summary');
      summary.textContent = textValue({ title: props.title }, 'Details');
      summary.style.cursor = 'pointer';
      const handler = isHandler(props.onToggle) ? (props.onToggle as HandlerRef).__handler : undefined;
      if (handler !== undefined) {
        summary.addEventListener('click', (event) => {
          event.preventDefault();
          send(handler, { kind: 'change', open: !details.open });
        });
      }
      details.appendChild(summary);
      children(details, node, theme, send, depth);
      element = details;
      break;
    }
    case 'virtualList': {
      // shortcut: the sandbox serializes up to 40 rows; add incremental window requests for longer lists.
      element = document.createElement('div');
      element.style.display = 'flex';
      element.style.flexDirection = 'column';
      element.style.width = '100%';
      boxStyle(element, { ...props, h: props.h ?? 240, overflow: props.scrollY === false ? 'visible' : 'auto' }, theme);
      element.style.gap = `${Number(props.gap) || 0}px`;
      children(element, node, theme, send, depth);
      break;
    }
    case 'settingsList': {
      element = document.createElement('div');
      element.style.display = 'flex';
      element.style.flexDirection = 'column';
      element.style.width = '100%';
      element.style.gap = '6px';
      if (typeof props.title === 'string' && props.title) {
        const title = document.createElement('div');
        title.textContent = props.title;
        title.style.fontSize = '12px';
        title.style.fontWeight = '600';
        title.style.color = theme.foreground;
        title.style.opacity = '0.7';
        element.appendChild(title);
      }
      const card = document.createElement('div');
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.borderRadius = '8px';
      card.style.overflow = 'hidden';
      card.style.border = `1px solid ${theme.border}`;
      card.style.background = theme.surface;
      children(card, node, theme, send, depth);
      element.appendChild(card);
      break;
    }
    case 'settingsRow': {
      element = document.createElement('div');
      element.style.display = 'flex';
      element.style.flexDirection = 'row';
      element.style.alignItems = 'center';
      element.style.gap = '10px';
      element.style.padding = '10px 12px';
      element.style.borderBottom = `1px solid ${theme.border}`;
      const body = document.createElement('div');
      body.style.display = 'flex';
      body.style.flexDirection = 'column';
      body.style.gap = '2px';
      body.style.flex = '1';
      body.style.minWidth = '0';
      const title = document.createElement('div');
      title.textContent = textValue({ text: props.title }, '');
      title.style.fontSize = '13px';
      title.style.fontWeight = '600';
      body.appendChild(title);
      if (typeof props.description === 'string' && props.description) {
        const description = document.createElement('div');
        description.textContent = props.description;
        description.style.fontSize = '12px';
        description.style.color = theme.foreground;
        description.style.opacity = '0.6';
        body.appendChild(description);
      }
      element.appendChild(body);
      children(element, node, theme, send, depth);
      break;
    }
    case 'table': {
      element = document.createElement('table');
      element.style.width = '100%';
      element.style.borderCollapse = 'collapse';
      element.style.fontSize = '12px';
      const columns = Array.isArray(props.columns) ? props.columns as { key?: string; title?: string }[] : [];
      const rows = Array.isArray(props.rows) ? props.rows as Record<string, unknown>[] : [];
      const head = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const column of columns) {
        const cell = document.createElement('th');
        cell.textContent = String(column.title ?? column.key ?? '');
        cell.style.textAlign = 'left';
        cell.style.padding = '6px';
        cell.style.borderBottom = `1px solid ${theme.border}`;
        headRow.appendChild(cell);
      }
      head.appendChild(headRow);
      element.appendChild(head);
      const body = document.createElement('tbody');
      rows.slice(0, 2000).forEach((row) => {
        const tr = document.createElement('tr');
        for (const column of columns) {
          const td = document.createElement('td');
          td.textContent = String(row[column.key ?? ''] ?? '');
          td.style.padding = '6px';
          td.style.borderBottom = `1px solid ${theme.border}`;
          tr.appendChild(td);
        }
        body.appendChild(tr);
      });
      element.appendChild(body);
      break;
    }
    case 'slider': {
      element = document.createElement('input');
      const slider = element as HTMLInputElement;
      slider.type = 'range';
      slider.min = String(Number(props.min) || 0);
      slider.max = String(Number(props.max) || 100);
      slider.step = String(Number(props.step) || 1);
      slider.value = String(Number(props.value) || 0);
      slider.disabled = Boolean(props.disabled);
      slider.style.width = '100%';
      bind(element, 'change', props, ['onChange'], send, () => ({ kind: 'change', numberValue: Number(slider.value), committed: true }));
      break;
    }
    default:
      throw new PluginGuiError(
        'unsupported-component',
        `The mobile host does not support the UI component "${kind}".`,
      );
  }
  return element;
}

export function renderPluginGui(
  container: HTMLElement,
  tree: unknown,
  theme: PluginGuiTheme,
  send: SendEvent,
): void {
  if (!tree || typeof tree !== 'object') {
    container.replaceChildren();
    return;
  }
  const element = renderNode(tree as RenderNode, theme, send);
  container.replaceChildren(element);
}
