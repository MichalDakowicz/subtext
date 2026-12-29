import { useLayoutEffect, useRef } from 'react';
import { useViewport } from '@xyflow/react';
import { NODE_HEIGHT, NODE_WIDTH, type Point } from './geometry';

/** The how-to line in the lower left; it steps aside whenever a card is under it. */
export function CanvasHint({ cards }: { cards: ReadonlyMap<string, Point> }) {
  const { x, y, zoom } = useViewport();
  const hint = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const element = hint.current;
    if (!element?.parentElement) return;
    const check = () => {
      const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = element;
      const covered = [...cards.values()].some(
        (card) =>
          card.x * zoom + x < left + width &&
          (card.x + NODE_WIDTH) * zoom + x > left &&
          card.y * zoom + y < top + height &&
          (card.y + NODE_HEIGHT) * zoom + y > top,
      );
      element.style.visibility = covered ? 'hidden' : 'visible';
    };
    check();
    const resize = new ResizeObserver(check);
    resize.observe(element.parentElement);
    return () => resize.disconnect();
  });

  return (
    <p className="canvas-hint" ref={hint}>
      Hover a card to trace its links. Click to open it.
    </p>
  );
}
