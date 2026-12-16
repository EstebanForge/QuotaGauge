import { createSignal } from 'solid-js';

const TOAST_MS = 1800;

export function createShareController() {
  const [messageVersion, setMessageVersion] = createSignal(0);
  let messageValue: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function setMessage(next: string | null) {
    messageValue = next;
    setMessageVersion((version) => version + 1);
  }

  function show(next: string) {
    setMessage(next);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => setMessage(null), TOAST_MS);
  }

  function dismiss() {
    if (timer) clearTimeout(timer);
    setMessage(null);
  }

  function dispose() {
    if (timer) clearTimeout(timer);
    timer = undefined;
    setMessage(null);
  }

  return {
    get message() {
      messageVersion();
      return messageValue;
    },
    show,
    dismiss,
    dispose,
  };
}
