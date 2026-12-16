const SPRING_RESPONSE_SECONDS = 0.42;
const SPRING_DAMPING = 0.8;
const SPRING_SETTLE_RESPONSES = 1.5;
const TAU = Math.PI * 2;

function springStep(progress: number) {
  const clamped = Math.min(1, Math.max(0, progress));
  const responseTime = clamped * SPRING_SETTLE_RESPONSES;
  const dampedFrequency = Math.sqrt(1 - SPRING_DAMPING ** 2);
  const phase = TAU * dampedFrequency * responseTime;
  const envelope = Math.exp(-SPRING_DAMPING * TAU * responseTime);
  return 1 - envelope * (Math.cos(phase) + (SPRING_DAMPING / dampedFrequency) * Math.sin(phase));
}

const springEnd = springStep(1);

/** SwiftUI-style response 0.42 / damping 0.80 spring, normalized to finish exactly at 1. */
export function springEasing(progress: number) {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return springStep(progress) / springEnd;
}

export function springMotion(reducedMotion: boolean) {
  return {
    duration: reducedMotion ? 0 : SPRING_RESPONSE_SECONDS * SPRING_SETTLE_RESPONSES * 1000,
    easing: springEasing,
  };
}

export const reorderFlip = springMotion;

const WAAPI_KEYFRAME_STEPS = 16;

export function sampleSpringKeyframes(
  buildFrame: (t: number) => Keyframe,
  steps = WAAPI_KEYFRAME_STEPS,
): Keyframe[] {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const progress = index / steps;
    return { ...buildFrame(springEasing(progress)), offset: progress };
  });
}

export function animateSlideExpand(node: HTMLElement, reducedMotion: boolean) {
  const { duration } = springMotion(reducedMotion);
  if (duration <= 0 || typeof node.animate !== 'function') return;
  const targetHeight = node.scrollHeight;
  if (targetHeight <= 0) return;
  node.animate(
    sampleSpringKeyframes((t) => ({
      height: `${t * targetHeight}px`,
      opacity: Math.min(1, t),
      overflow: 'hidden',
    })),
    { duration },
  );
}

/** Records `[data-reorder-id]` positions before a change and FLIP-animates moved items after DOM commit. */
export function createFlipTracker(getContainer: () => HTMLElement | undefined, selector: string) {
  let previousRects = new Map<string, DOMRect>();

  function measure() {
    const container = getContainer();
    if (!container) return new Map<string, DOMRect>();
    const rects = new Map<string, DOMRect>();
    for (const element of container.querySelectorAll<HTMLElement>(selector)) {
      const id = element.dataset.reorderId;
      if (id) rects.set(id, element.getBoundingClientRect());
    }
    return rects;
  }

  return {
    snapshot() {
      previousRects = measure();
    },
    animate(disabled: boolean) {
      const container = getContainer();
      if (!container) return;
      const nextRects = measure();
      const { duration } = reorderFlip(disabled);
      if (duration > 0) {
        for (const element of container.querySelectorAll<HTMLElement>(selector)) {
          const id = element.dataset.reorderId;
          if (!id || typeof element.animate !== 'function') continue;
          const prev = previousRects.get(id);
          const next = nextRects.get(id);
          if (!prev || !next) continue;
          const dx = prev.left - next.left;
          const dy = prev.top - next.top;
          if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
          element.animate(
            sampleSpringKeyframes((t) => ({
              transform: `translate3d(${(1 - t) * dx}px, ${(1 - t) * dy}px, 0)`,
            })),
            { duration },
          );
        }
      }
      previousRects = nextRects;
    },
  };
}
