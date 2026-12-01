import { describe, expect, it, vi } from 'vitest';
import { Stage } from '../src/client/ui/Stage';

type StageProps = Parameters<typeof Stage>[0];
type StageClickHandler = (event: { target: HTMLElement }) => void;

function installedHandler(props: StageProps): StageClickHandler | undefined {
  return Stage(props).props.onClick as StageClickHandler | undefined;
}

function element(tagName: string, ancestors: string[] = []): HTMLElement {
  const chain = [tagName, ...ancestors].map((tag) => ({ tagName: tag }) as HTMLElement);
  return {
    closest(selector: string) {
      const tags = selector.split(',').map((part) => part.trim().toLowerCase());
      return chain.find((node) => tags.includes(node.tagName.toLowerCase())) ?? null;
    },
  } as unknown as HTMLElement;
}

describe('Stage onTap', () => {
  it('(1) клик по видео вызывает onTap', () => {
    const onTap = vi.fn();
    const handler = installedHandler({ videoRef: null, onTap });
    expect(handler).toBeTypeOf('function');

    handler?.({ target: element('VIDEO') });
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('(2) клик по кнопке и её иконке не вызывает onTap', () => {
    const onTap = vi.fn();
    const handler = installedHandler({ videoRef: null, onTap });
    expect(handler).toBeTypeOf('function');

    handler?.({ target: element('BUTTON') });
    handler?.({ target: element('SPAN', ['BUTTON']) });
    expect(onTap).not.toHaveBeenCalled();
  });

  it('(3) без onTap обработчик клика не назначен', () => {
    expect(installedHandler({ videoRef: null })).toBeUndefined();
  });

  it('(4) перетаскивание по нативному плееру не вызывает onTap', () => {
    const onTap = vi.fn();
    const section = element('SECTION');
    const vnode = Stage({ videoRef: null, onTap });
    const down = vnode.props.onPointerDown as unknown as ((event: unknown) => void) | undefined;
    const click = vnode.props.onClick as unknown as ((event: unknown) => void) | undefined;

    down?.({ currentTarget: section, clientX: 10, clientY: 10 });
    click?.({ currentTarget: section, target: element('DIV'), clientX: 80, clientY: 10 });
    expect(onTap).not.toHaveBeenCalled();

    down?.({ currentTarget: section, clientX: 10, clientY: 10 });
    click?.({ currentTarget: section, target: element('DIV'), clientX: 12, clientY: 11 });
    expect(onTap).toHaveBeenCalledTimes(1);
  });
});
