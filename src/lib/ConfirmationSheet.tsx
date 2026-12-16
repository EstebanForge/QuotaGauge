import { onSettled } from 'solid-js';
import Icon from './Icon';

interface Props {
  title: string;
  message: string;
  confirmLabel: string;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmationSheet(props: Props) {
  let sheet: HTMLDivElement | undefined = undefined;
  let cancelButton: HTMLButtonElement | undefined = undefined;
  const pending = () => props.pending ?? false;

  onSettled(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelButton?.focus();
    return () => previousFocus?.focus();
  });

  function handleKeydown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape' && !pending()) {
      event.preventDefault();
      props.onCancel();
      return;
    }
    if (event.key !== 'Tab' || !sheet) return;
    const controls = [...sheet.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    if (controls.length === 0) return;
    const first = controls[0];
    const last = controls.at(-1)!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      class="confirmation-backdrop"
      role="presentation"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={handleKeydown}
    >
      <div
        class="confirmation-sheet"
        ref={(el) => (sheet = el)}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirmation-title"
        aria-describedby="confirmation-message"
      >
        <span class="confirmation-sheet__icon">
          <Icon name="warning" size={18} strokeWidth={1.9} />
        </span>
        <div class="confirmation-sheet__copy">
          <h1 id="confirmation-title">{props.title}</h1>
          <p id="confirmation-message">{props.message}</p>
        </div>
        <div class="confirmation-sheet__actions">
          <button
            ref={(el) => (cancelButton = el)}
            type="button"
            disabled={pending()}
            onClick={() => props.onCancel()}
          >
            Cancel
          </button>
          <button
            class="confirmation-sheet__confirm"
            type="button"
            disabled={pending()}
            onClick={() => props.onConfirm()}
          >
            {pending() ? 'Resetting…' : props.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
