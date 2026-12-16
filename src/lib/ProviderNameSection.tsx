import { createEffect, createSignal } from 'solid-js';
import type { ProviderCatalogIndex } from './metrics';
import { withProviderName } from './providerNames';
import type { AppSettings, ProviderLayout } from './types';

interface Props {
  settings: AppSettings;
  provider: ProviderLayout;
  catalog: ProviderCatalogIndex;
  onChange: (settings: AppSettings) => void;
}

export default function ProviderNameSection(props: Props) {
  const [draft, setDraft] = createSignal(props.settings.providerNames[props.provider.id] ?? '');
  const [focused, setFocused] = createSignal(false);
  const defaultName = () => props.catalog.displayName(props.provider.id);

  createEffect(
    () => props.settings.providerNames[props.provider.id] ?? '',
    (persisted) => {
      if (!focused()) setDraft(persisted);
    },
  );

  function commit() {
    const changed = withProviderName(props.settings, props.provider.id, draft());
    if (changed !== props.settings) props.onChange(changed);
  }

  function cancel(input: HTMLInputElement) {
    setDraft(props.settings.providerNames[props.provider.id] ?? '');
    input.blur();
  }

  return (
    <section
      class="provider-name-section"
      aria-labelledby={`provider-name-title-${props.provider.id}`}
    >
      <h2 id={`provider-name-title-${props.provider.id}`}>Name</h2>
      <div class="provider-name-card">
        <input
          type="text"
          maxlength={48}
          value={draft()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          placeholder={defaultName()}
          aria-label={`Name for ${defaultName()}`}
          autocomplete="off"
          onFocus={() => setFocused(true)}
          onBlur={() => {
            commit();
            setFocused(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              cancel(event.currentTarget);
            }
          }}
        />
      </div>
    </section>
  );
}
