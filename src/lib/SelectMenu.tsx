import { For, Show, createSignal, flush, onSettled } from 'solid-js';
import { Portal } from '@solidjs/web';
import Icon from './Icon';

export interface SelectOption {
  value: string;
  label: string;
}

interface Props {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  variant?: 'field' | 'title';
}

export default function SelectMenu(props: Props) {
  let root: HTMLDivElement | undefined = undefined;
  let listbox: HTMLDivElement | undefined = undefined;
  const [open, setOpen] = createSignal(false);
  const [openAbove, setOpenAbove] = createSignal(false);
  const [maxListHeight, setMaxListHeight] = createSignal(240);
  const [listTop, setListTop] = createSignal(8);
  const [listLeft, setListLeft] = createSignal(8);
  const [triggerWidth, setTriggerWidth] = createSignal(132);
  const [positioned, setPositioned] = createSignal(false);

  const variant = () => props.variant ?? 'field';
  const listboxId = `select-menu-${Math.random().toString(36).slice(2)}`;
  const selectedLabel = () =>
    props.options.find((option) => option.value === props.value)?.label ?? props.value;

  onSettled(() => {
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (root && !root.contains(target) && !listbox?.contains(target)) setOpen(false);
    };
    const reposition = () => {
      if (open()) placeListbox();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  });

  function placeListbox(estimatedHeight = listbox?.scrollHeight || props.options.length * 24 + 12) {
    const trigger = root?.querySelector<HTMLButtonElement>('[role="combobox"]');
    if (!root || !trigger) return;

    const triggerBounds = trigger.getBoundingClientRect();
    const boundaryTop = 8;
    const boundaryBottom = window.innerHeight - 8;
    const gap = 5;
    const spaceAbove = Math.max(0, triggerBounds.top - boundaryTop - gap);
    const spaceBelow = Math.max(0, boundaryBottom - triggerBounds.bottom - gap);

    const above = spaceBelow < Math.min(estimatedHeight, 120) && spaceAbove > spaceBelow;
    const maxH = Math.max(48, Math.floor(above ? spaceAbove : spaceBelow));
    setOpenAbove(above);
    setMaxListHeight(maxH);
    setTriggerWidth(Math.round(triggerBounds.width));

    const renderedHeight = Math.min(estimatedHeight, maxH);
    const renderedWidth =
      listbox?.offsetWidth || Math.max(triggerBounds.width, variant() === 'title' ? 138 : 132);
    const preferredTop = above
      ? triggerBounds.top - gap - renderedHeight
      : triggerBounds.bottom + gap;
    const preferredLeft =
      variant() === 'title' ? triggerBounds.left - 5 : triggerBounds.right - renderedWidth;
    setListTop(
      Math.round(Math.min(Math.max(boundaryTop, preferredTop), boundaryBottom - renderedHeight)),
    );
    setListLeft(
      Math.round(Math.min(Math.max(8, preferredLeft), window.innerWidth - 8 - renderedWidth)),
    );
    setPositioned(true);
  }

  function openAndFocus(position: 'selected' | 'first' | 'last' = 'selected') {
    setPositioned(false);
    setOpen(true);
    flush();
    placeListbox();
    const items = listbox?.querySelectorAll<HTMLButtonElement>('[role="option"]');
    if (!items?.length) return;
    const selected = props.options.findIndex((option) => option.value === props.value);
    const index = position === 'first' ? 0 : position === 'last' ? items.length - 1 : selected;
    items[Math.max(0, index)]?.focus();
  }

  function choose(next: string) {
    setOpen(false);
    if (next !== props.value) props.onChange(next);
    root?.querySelector<HTMLButtonElement>('[role="combobox"]')?.focus();
  }

  function triggerKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openAndFocus(event.key === 'ArrowDown' ? 'selected' : 'first');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openAndFocus('last');
    }
  }

  function optionKeydown(event: KeyboardEvent) {
    const item = event.currentTarget as HTMLButtonElement;
    if (event.key === 'Escape' || event.key === 'Tab') {
      setOpen(false);
      if (event.key === 'Escape') {
        event.preventDefault();
        root?.querySelector<HTMLButtonElement>('[role="combobox"]')?.focus();
      }
      return;
    }
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    )
      return;
    event.preventDefault();
    const items = [...(listbox?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
    const current = items.indexOf(item);
    const index =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : event.key === 'ArrowDown'
            ? (current + 1) % items.length
            : (current - 1 + items.length) % items.length;
    items[index]?.focus();
  }

  return (
    <div
      class={['select-menu', { 'select-menu--title': variant() === 'title' }]}
      ref={(el) => (root = el)}
    >
      <button
        type="button"
        class="select-menu__trigger"
        role="combobox"
        aria-label={props.label}
        aria-controls={listboxId}
        aria-expanded={open() ? 'true' : 'false'}
        aria-haspopup="listbox"
        onClick={() => (open() ? setOpen(false) : openAndFocus())}
        onKeyDown={triggerKeydown}
      >
        <span>{selectedLabel()}</span>
        <Icon name="chevron-down" size={12} strokeWidth={2} />
      </button>
      <Show when={open()}>
        <Portal>
          <div
            class={[
              'select-menu__list',
              {
                'select-menu__list--above': openAbove(),
                'select-menu__list--title': variant() === 'title',
                'select-menu__list--pending': !positioned(),
              },
            ]}
            id={listboxId}
            role="listbox"
            aria-label={props.label}
            style={{
              '--select-menu-max-height': `${maxListHeight()}px`,
              '--select-menu-trigger-width': `${triggerWidth()}px`,
              top: `${listTop()}px`,
              left: `${listLeft()}px`,
            }}
            ref={(el) => (listbox = el)}
          >
            <For each={props.options.map((option) => option.value)}>
              {(optionValue) => {
                const option = () => props.options.find((item) => item.value === optionValue);
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={optionValue === props.value ? 'true' : 'false'}
                    class={{ active: optionValue === props.value }}
                    onClick={() => choose(optionValue)}
                    onKeyDown={optionKeydown}
                  >
                    <span class="select-menu__check">
                      <Show when={optionValue === props.value}>
                        <Icon name="check" size={12} strokeWidth={2.2} />
                      </Show>
                    </span>
                    <span>{option()?.label ?? optionValue}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Portal>
      </Show>
    </div>
  );
}
