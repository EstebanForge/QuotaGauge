import { createSignal, onSettled } from 'solid-js';

interface Props {
  initialValue: string;
  onRename: (name: string) => void;
  onCancel: () => void;
}

export default function RenameProviderSheet(props: Props) {
  const [draft, setDraft] = createSignal(props.initialValue);
  let sheet: HTMLDivElement | undefined = undefined;
  let input: HTMLInputElement | undefined = undefined;

  onSettled(() => {
    input?.focus();
    input?.select();
  });

  function handleKeydown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      props.onCancel();
      return;
    }
    if (event.key !== 'Tab' || !sheet) return;
    const controls = [
      ...sheet.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled)'),
    ];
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
      class="rename-backdrop"
      role="presentation"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={handleKeydown}
    >
      <div
        class="rename-sheet"
        ref={(el) => (sheet = el)}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-title"
        aria-describedby="rename-message"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            props.onRename(draft());
          }}
        >
          <h1 id="rename-title">Rename Card</h1>
          <input
            ref={(el) => (input = el)}
            value={draft()}
            onInput={(event) => setDraft(event.currentTarget.value)}
            type="text"
            maxlength={48}
            placeholder="Name"
            aria-label="Name"
          />
          <p id="rename-message">Leave the name empty to go back to the default.</p>
          <div class="rename-sheet__actions">
            <button type="button" onClick={() => props.onCancel()}>
              Cancel
            </button>
            <button class="rename-sheet__confirm" type="submit">
              Rename
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
