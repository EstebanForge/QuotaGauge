import { createEffect, onCleanup } from 'solid-js';
import { pointerReorder, type PointerReorderOptions } from './pointerReorder';

export function createPointerReorderRef(options: () => PointerReorderOptions) {
  let el: HTMLElement | undefined;
  let handle: ReturnType<typeof pointerReorder> | undefined;

  createEffect(options, (next) => {
    if (!el) return;
    if (!handle) handle = pointerReorder(el, next);
    else handle.update(next);
  });

  onCleanup(() => {
    handle?.destroy();
    handle = undefined;
    el = undefined;
  });

  return (node: HTMLElement) => {
    el = node;
    if (!handle) handle = pointerReorder(node, options());
  };
}
