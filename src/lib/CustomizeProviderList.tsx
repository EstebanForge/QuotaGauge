import { For, createEffect, createMemo, untrack } from 'solid-js';
import type { AppSettings, ProviderLayout } from './types';
import type { ProviderCatalogIndex } from './metrics';
import Icon from './Icon';
import { createFlipTracker } from './motion';
import ProviderIcon from './ProviderIcon';
import { createPointerReorderRef } from './reorderRef';

interface Props {
  settings: AppSettings;
  catalog: ProviderCatalogIndex;
  onOpen: (providerId: string) => void;
  onChange: (settings: AppSettings) => void;
  onReorderStart: () => void;
  onReorderEnd: (moved: boolean, cancelled?: boolean) => void;
  onSettings: () => void;
  reducedMotion: boolean;
}

export default function CustomizeProviderList(props: Props) {
  const providerDisplayName = (id: string) =>
    props.catalog.displayName(id, props.settings.providerNames);

  function updateProvider(provider: ProviderLayout) {
    props.onChange({
      ...props.settings,
      providers: props.settings.providers.map((item) =>
        item.id === provider.id ? provider : item,
      ),
    });
  }

  function reorder(draggedId: string, targetId: string) {
    if (draggedId === targetId) return;
    const enabled = props.settings.providers.filter((provider) => provider.enabled);
    const from = enabled.findIndex((provider) => provider.id === draggedId);
    const to = enabled.findIndex((provider) => provider.id === targetId);
    if (from < 0 || to < 0) return;
    const [provider] = enabled.splice(from, 1);
    enabled.splice(to, 0, provider);
    props.onChange({
      ...props.settings,
      providers: [...enabled, ...props.settings.providers.filter((provider) => !provider.enabled)],
    });
  }

  const providerIds = createMemo(() =>
    props.settings.providers
      .filter((provider) => props.catalog.provider(provider.id))
      .map((provider) => provider.id),
  );

  let listElement: HTMLDivElement | undefined = undefined;
  const rowFlip = createFlipTracker(() => listElement, '.provider-list-row[data-reorder-id]');

  createEffect(
    () =>
      props.settings.providers
        .filter((provider) => provider.enabled && props.catalog.provider(provider.id))
        .map((provider) => provider.id)
        .join(','),
    (_, prev) => {
      if (prev === undefined) rowFlip.snapshot();
      else rowFlip.animate(untrack(() => props.reducedMotion));
    },
  );

  return (
    <section class="screen customize-screen" aria-label="Customize">
      <div class="customize-list" role="list" ref={(el) => (listElement = el)}>
        <For each={providerIds()}>
          {(providerId) => {
            const provider = () => props.settings.providers.find((item) => item.id === providerId)!;
            const rowRef = createPointerReorderRef(() => ({
              id: providerId,
              group: 'customize-providers',
              label: providerDisplayName(providerId),
              disabled: !provider().enabled,
              gripOnly: true,
              touchGripOnly: true,
              onReorder: (targetId) => reorder(providerId, targetId),
              onStart: props.onReorderStart,
              onEnd: props.onReorderEnd,
            }));
            return (
              <div
                role="listitem"
                class={['provider-list-row', { inactive: !provider().enabled }]}
                data-reorder-group={provider().enabled ? 'customize-providers' : undefined}
                data-reorder-id={provider().enabled ? providerId : undefined}
                ref={rowRef}
              >
                <span
                  class="reorder-grip"
                  data-reorder-handle
                  data-reorder-touch-handle
                  role="button"
                  tabindex={provider().enabled ? 0 : undefined}
                  aria-label={`Move ${providerDisplayName(providerId)}`}
                  aria-describedby="reorder-instructions"
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                >
                  <Icon name="grip-lines" size={16} strokeWidth={2} />
                </span>
                <button
                  class="provider-list-main"
                  type="button"
                  onClick={() => props.onOpen(providerId)}
                >
                  <ProviderIcon providerId={providerId} />
                  <span>
                    <b>{providerDisplayName(providerId)}</b>
                    <small>{provider().metrics.length} metrics</small>
                  </span>
                </button>
                <label class="switch">
                  <input
                    aria-label={`Enable ${providerId}`}
                    type="checkbox"
                    checked={provider().enabled}
                    onChange={(event) =>
                      updateProvider({ ...provider(), enabled: event.currentTarget.checked })
                    }
                  />
                  <span></span>
                </label>
                <button
                  class="chevron"
                  type="button"
                  aria-label={`Customize ${providerId}`}
                  onClick={() => props.onOpen(providerId)}
                >
                  <Icon name="chevron-right" size={13} strokeWidth={2.2} />
                </button>
              </div>
            );
          }}
        </For>
      </div>
      <button
        class="screen-cross-link"
        type="button"
        aria-label="Settings"
        onClick={() => props.onSettings()}
      >
        <Icon name="gear" size={17} />
        <span>
          <b>Settings</b>
          <small>Notifications, appearance and more</small>
        </span>
        <Icon name="chevron-right" size={13} strokeWidth={2.2} />
      </button>
    </section>
  );
}
