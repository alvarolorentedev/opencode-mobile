import type { PluginGuiTheme } from '@/features/extensions/model/plugin-gui';
import { token, type RenderNode, type SendEvent } from '@/features/extensions/ui/plugin-gui-renderer-style';
import { isHandler } from '@/features/extensions/ui/plugin-gui-renderer-style';

function svgElement(name: string, attributes: Record<string, unknown>) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) {
    if (typeof value === 'string' || typeof value === 'number') element.setAttribute(key, String(value));
  }
  return element;
}

export function renderCanvas(
  node: RenderNode,
  theme: PluginGuiTheme,
  send: SendEvent,
  renderChildren: (element: HTMLElement, node: RenderNode, theme: PluginGuiTheme, send: SendEvent, depth: number) => void,
) {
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
      fill, stroke,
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
        ...common, x: Number(shape.x) || 0, y: Number(shape.y) || 0,
        width: Number(shape.w ?? shape.width) || 0, height: Number(shape.h ?? shape.height) || 0,
        rx: Number(shape.radius) || 0,
      }));
    }
  }
  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';
  wrapper.style.width = '100%';
  wrapper.appendChild(svg);
  const pointer = ['onPointerDown', 'onPointer'].find((key) => isHandler(props[key]));
  if (pointer) {
    const handler = props[pointer] as { __handler: number };
    wrapper.addEventListener('pointerdown', (event) => {
      const pointerEvent = event as PointerEvent;
      send(handler.__handler, { kind: 'pointer', x: pointerEvent.offsetX, y: pointerEvent.offsetY });
    });
  }
  renderChildren(wrapper, node, theme, send, 1);
  return wrapper;
}
