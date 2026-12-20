import { PluginGuiError, type PluginGuiTheme } from '@/features/extensions/model/plugin-gui';

type HandlerRef = { __handler: number };
type RenderNode = {
  kind: string;
  props: Record<string, unknown>;
  children: unknown[];
  text?: string;
};

type SendEvent = (handler: number, event: Record<string, unknown>) => void;

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([0-9.,\s%]+\))$/i;
const SAFE_SIZE = /^(\d+(?:\.\d+)?(px|%|rem|em|vh|vw)|full|auto)$/i;

function isHandler(value: unknown): value is HandlerRef {
  return Boolean(value && typeof value === 'object' && typeof (value as HandlerRef).__handler === 'number');
}

function token(value: unknown, theme: PluginGuiTheme): string | undefined {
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

function size(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return `${value}px`;
  if (typeof value === 'string' && SAFE_SIZE.test(value)) {
    if (value === 'full') return '100%';
    if (value === 'auto') return 'auto';
    return value;
  }
  return undefined;
}

function boxStyle(element: HTMLElement, props: Record<string, unknown>, theme: PluginGuiTheme) {
  const style = element.style;
  const width = size(props.w ?? props.width);
  const height = size(props.h ?? props.height);
  if (width) style.width = width;
  if (height) style.height = height;
  if (props.minW !== undefined) style.minWidth = size(props.minW) ?? '';
  if (props.minH !== undefined) style.minHeight = size(props.minH) ?? '';
  if (props.maxW !== undefined) style.maxWidth = size(props.maxW) ?? '';
  if (props.grow !== undefined) style.flexGrow = String(Number(props.grow) || 0);
  if (props.shrink !== undefined) style.flexShrink = String(Number(props.shrink) || 0);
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
  const overflow = props.overflow;
  if (overflow === 'auto' || overflow === 'hidden' || overflow === 'scroll') style.overflow = overflow;
  if (props.position === 'relative' || props.position === 'absolute' || props.position === 'sticky') {
    style.position = props.position;
  }
  if (props.align !== undefined) style.alignItems = String(props.align);
  if (props.justify !== undefined) style.justifyContent = String(props.justify);
  if (props.wrap === true) style.flexWrap = 'wrap';
  const fill = token(props.fill ?? props.bg, theme);
  if (fill) style.background = fill;
  const border = token(props.border, theme);
  if (border) {
    style.border = `${Number(props.borderWidth) || 1}px solid ${border}`;
  }
  if (props.opacity !== undefined) style.opacity = String(Math.max(0, Math.min(1, Number(props.opacity))));
}

function textStyle(element: HTMLElement, props: Record<string, unknown>, theme: PluginGuiTheme) {
  const style = element.style;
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
}

function textValue(props: Record<string, unknown>, fallback = '') {
  const value = props.text ?? props.label ?? props.title ?? props.content ?? props.value ?? fallback;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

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

function svgElement(name: string, attributes: Record<string, unknown>) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) {
    if (typeof value === 'string' || typeof value === 'number') element.setAttribute(key, String(value));
  }
  return element;
}

function canvas(node: RenderNode, theme: PluginGuiTheme, send: SendEvent) {
  const props = node.props;
  const width = Number(props.w) || 320;
  const height = Number(props.h) || 180;
  const svg = svgElement('svg', {
    width: '100%',
    height: '100%',
    viewBox: Array.isArray(props.viewBox) ? props.viewBox.join(' ') : `0 0 ${width} ${height}`,
    role: 'img',
  });
  const shapes = Array.isArray(props.shapes) ? props.shapes : [];
  for (const raw of shapes) {
    if (!raw || typeof raw !== 'object') continue;
    const shape = raw as Record<string, any>;
    const stroke = token(shape.stroke, theme) ?? 'currentColor';
    const fill = token(shape.fill, theme) ?? 'none';
    const common = {
      fill,
      stroke,
      'stroke-width': Number(shape.strokeWidth) || 1,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    };
    if (shape.kind === 'line' && Array.isArray(shape.from) && Array.isArray(shape.to)) {
      svg.appendChild(svgElement('line', { ...common, x1: shape.from[0], y1: shape.from[1], x2: shape.to[0], y2: shape.to[1] }));
    } else if (shape.kind === 'circle' && Array.isArray(shape.center)) {
      svg.appendChild(svgElement('circle', { ...common, cx: shape.center[0], cy: shape.center[1], r: Number(shape.radius) || 0 }));
    } else if (shape.kind === 'polyline' && Array.isArray(shape.points)) {
      svg.appendChild(svgElement('polyline', { ...common, points: shape.points.map((point: number[]) => point.join(',')).join(' ') }));
    } else if (shape.kind === 'path' && typeof shape.d === 'string' && shape.d.length <= 32768) {
      svg.appendChild(svgElement('path', { ...common, d: shape.d }));
    } else if (shape.kind === 'rect') {
      svg.appendChild(svgElement('rect', {
        ...common,
        x: Number(shape.x) || 0,
        y: Number(shape.y) || 0,
        width: Number(shape.w ?? shape.width) || 0,
        height: Number(shape.h ?? shape.height) || 0,
        rx: Number(shape.radius) || 0,
      }));
    }
  }
  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';
  wrapper.style.width = '100%';
  wrapper.appendChild(svg);
  bind(wrapper, 'pointerdown', props, ['onPointerDown', 'onPointer'], send, (event) => {
    const pointer = event as PointerEvent;
    return { kind: 'pointer', x: pointer.offsetX, y: pointer.offsetY };
  });
  children(wrapper, node, theme, send, 1);
  return wrapper;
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
      boxStyle(element, props, theme);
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
      textStyle(element, props, theme);
      element.style.whiteSpace = 'pre-wrap';
      element.style.overflowWrap = 'anywhere';
      if (kind === 'badge' || kind === 'pill') {
        element.style.display = 'inline-flex';
        element.style.padding = '2px 7px';
        element.style.borderRadius = '999px';
        element.style.background = token(props.variant === 'danger' ? 'status-danger' : 'accent', theme) ?? theme.tint;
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
      button.textContent = kind === 'iconButton' ? textValue(props, '•') : textValue(props);
      button.disabled = Boolean(props.disabled);
      boxStyle(button, { ...props, pad: props.pad ?? 8, radius: props.radius ?? 6, fill: props.variant === 'primary' ? 'accent' : props.fill ?? 'surface-1' }, theme);
      button.style.color = props.variant === 'primary' ? theme.background : theme.foreground;
      button.style.border = `1px solid ${theme.border}`;
      button.style.font = 'inherit';
      bind(button, 'click', props, ['onPress', 'onClick'], send, () => ({ kind: 'press' }));
      element = button;
      break;
    }
    case 'field': {
      element = document.createElement('input');
      const input = element as HTMLInputElement;
      input.type = 'text';
      input.value = typeof props.value === 'string' ? props.value : '';
      input.placeholder = typeof props.placeholder === 'string' ? props.placeholder : '';
      input.disabled = Boolean(props.disabled);
      input.style.width = '100%';
      input.style.padding = '8px';
      input.style.borderRadius = '6px';
      input.style.border = `1px solid ${theme.border}`;
      input.style.background = theme.background;
      input.style.color = theme.foreground;
      input.style.font = 'inherit';
      bind(element, 'input', props, ['onChange', 'onInput'], send, () => ({ kind: 'submit', text: input.value }));
      bind(element, 'keydown', props, ['onSubmit'], send, (event) => {
        if ((event as KeyboardEvent).key !== 'Enter') return { kind: 'noop' };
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
      element.style.height = size(props.height) ?? '6px';
      element.style.background = theme.border;
      element.style.borderRadius = '999px';
      element.style.overflow = 'hidden';
      const fill = document.createElement('div');
      const max = Number(props.max) || 100;
      const value = Number(props.value) || 0;
      fill.style.width = `${Math.max(0, Math.min(100, (value / max) * 100))}%`;
      fill.style.height = '100%';
      fill.style.background = token(props.tone, theme) ?? theme.tint;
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
      textStyle(element, props, theme);
      element.style.whiteSpace = 'pre-wrap';
      element.textContent = node.text ?? '';
      break;
    }
    case 'code': {
      element = document.createElement('pre');
      textStyle(element, { ...props, mono: true }, theme);
      element.style.whiteSpace = 'pre-wrap';
      element.style.overflow = 'auto';
      element.textContent = node.text ?? '';
      break;
    }
    case 'icon':
    case 'keybind': {
      element = document.createElement('span');
      element.textContent = node.text ?? textValue(props, typeof props.name === 'string' ? props.name : '');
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
      element = canvas(node, theme, send);
      break;
    case 'tabs':
    case 'segmented': {
      element = document.createElement('div');
      element.style.display = 'flex';
      element.style.gap = '6px';
      const items = Array.isArray(props.items) ? props.items : [];
      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as { id?: unknown; label?: unknown };
        if (typeof item.id !== 'string') continue;
        const button = document.createElement('button');
        button.type = 'button';
        const selected = item.id === props.value;
        button.textContent = typeof item.label === 'string' ? item.label : item.id;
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
      const options = Array.isArray(props.options) ? props.options : [];
      for (const raw of options) {
        if (!raw || typeof raw !== 'object') continue;
        const option = raw as { id?: unknown; label?: unknown };
        if (typeof option.id !== 'string') continue;
        const node = document.createElement('option');
        node.value = option.id;
        node.textContent = typeof option.label === 'string' ? option.label : option.id;
        if (props.value === option.id) node.selected = true;
        select.appendChild(node);
      }
      bind(element, 'change', props, ['onChange'], send, () => ({ kind: 'change', value: select.value }));
      break;
    }
    case 'collapsible': {
      const details = document.createElement('details');
      details.open = props.open !== false;
      const summary = document.createElement('summary');
      summary.textContent = textValue(props, 'Details');
      details.appendChild(summary);
      children(details, node, theme, send, depth);
      element = details;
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
