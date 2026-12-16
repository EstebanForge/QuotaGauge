import type { AppScreen } from './screens';
import { sampleSpringKeyframes } from './motion';

type EasingFunction = (t: number) => number;

interface TransitionConfig {
  duration: number;
  easing: EasingFunction;
  css: (t: number, u?: number) => string;
}

interface PageTransitionOptions {
  direction: number;
  duration: number;
  easing: EasingFunction;
}

export function shouldSlideBetweenScreens(from: AppScreen, to: AppScreen) {
  return from !== to;
}

export function horizontalPageTransition(
  _node: Element,
  { direction, duration, easing }: PageTransitionOptions,
): TransitionConfig {
  const distance = _node.getBoundingClientRect().width * direction;
  return {
    duration,
    easing,
    css: (t) => `transform: translate3d(${(1 - t) * distance}px, 0, 0);`,
  };
}

export function animateHorizontalPage(node: Element, options: PageTransitionOptions) {
  const transition = horizontalPageTransition(node, options);
  if (transition.duration <= 0 || typeof node.animate !== 'function') return;
  const distance = node.getBoundingClientRect().width * options.direction;
  if (distance === 0) return;
  node.animate(
    sampleSpringKeyframes((t) => ({
      transform: `translate3d(${(1 - t) * distance}px, 0, 0)`,
    })),
    { duration: transition.duration },
  );
}
