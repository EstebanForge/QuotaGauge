import { For, Show, createSignal, onCleanup } from 'solid-js';
import type { ProviderCatalogIndex } from './metrics';
import type { AppSettings, MetricLayout, MetricSection, ProviderLayout } from './types';
import Icon from './Icon';
import ProviderApiKeySection from './ProviderApiKeySection';
import ProviderNameSection from './ProviderNameSection';
import { createPointerReorderRef } from './reorderRef';
import { canRenameProvider } from './providerNames';

interface Props {
  settings: AppSettings;
  providerId: string;
  catalog: ProviderCatalogIndex;
  renamableProviderIds: string[];
  onChange: (settings: AppSettings) => void;
  onNameChange: (settings: AppSettings) => void;
  onReorderStart: () => void;
  onReorderEnd: (moved: boolean, cancelled?: boolean) => void;
  reducedMotion: boolean;
}

export default function CustomizeProviderDetail(props: Props) {
  const metricDefinition = (id: string) => props.catalog.metric(id);
  const providerDisplayName = (id: string) =>
    props.catalog.displayName(id, props.settings.providerNames);

  const [message, setMessage] = createSignal('');
  const [messageKind, setMessageKind] = createSignal<'success' | 'denied'>('success');
  let messageTimer: ReturnType<typeof setTimeout> | undefined;

  onCleanup(() => {
    if (messageTimer) clearTimeout(messageTimer);
  });

  const provider = () => props.settings.providers.find((item) => item.id === props.providerId);

  function updateProvider(next: ProviderLayout) {
    props.onChange({
      ...props.settings,
      providers: props.settings.providers.map((item) => (item.id === next.id ? next : item)),
    });
  }

  function updateMetric(metric: MetricLayout) {
    const p = provider();
    if (!p) return;
    updateProvider({
      ...p,
      metrics: p.metrics.map((item) => (item.id === metric.id ? metric : item)),
    });
  }

  function togglePin(metric: MetricLayout, button: HTMLButtonElement) {
    const p = provider();
    if (!p || !metricDefinition(metric.id)?.pinnable) return;
    if (!metric.pinned && p.metrics.filter((item) => item.pinned).length >= 2) {
      showMessage('Up to 2 stars per provider', 'denied');
      if (!props.reducedMotion) {
        button.animate?.(
          [
            { transform: 'translateX(0)' },
            { transform: 'translateX(5px)' },
            { transform: 'translateX(-5px)' },
            { transform: 'translateX(5px)' },
            { transform: 'translateX(-5px)' },
            { transform: 'translateX(5px)' },
            { transform: 'translateX(0)' },
          ],
          { duration: 400, delay: 100 },
        );
      }
      return;
    }
    showMessage(metric.pinned ? 'Removed from menu bar' : 'Starred for menu bar', 'success');
    updateMetric({ ...metric, pinned: !metric.pinned });
  }

  function showMessage(text: string, kind: 'success' | 'denied') {
    setMessage(text);
    setMessageKind(kind);
    if (messageTimer) clearTimeout(messageTimer);
    messageTimer = setTimeout(() => setMessage(''), 2500);
  }

  function reorder(
    draggedId: string,
    target: MetricLayout,
    section: MetricSection = target.section,
  ) {
    const p = provider();
    if (!p || draggedId === target.id) return;
    const metrics = [...p.metrics];
    const from = metrics.findIndex((metric) => metric.id === draggedId);
    const to = metrics.findIndex((metric) => metric.id === target.id);
    if (from < 0 || to < 0) return;
    const [source] = metrics.splice(from, 1);
    const moved = { ...source, section };
    metrics.splice(to, 0, moved);
    updateProvider({ ...p, metrics });
  }

  function moveIntoSection(draggedId: string, section: MetricSection) {
    const p = provider();
    if (!p) return;
    const metrics = [...p.metrics];
    const from = metrics.findIndex((metric) => metric.id === draggedId);
    if (from < 0) return;
    const [source] = metrics.splice(from, 1);
    const moved = { ...source, section };
    const lastInSection = metrics.reduce(
      (last, metric, index) => (metric.section === section ? index : last),
      -1,
    );
    const insertAt =
      lastInSection >= 0 ? lastInSection + 1 : section === 'alwaysVisible' ? 0 : metrics.length;
    metrics.splice(insertAt, 0, moved);
    updateProvider({ ...p, metrics });
  }

  return (
    <Show when={provider()}>
      {(p) => (
        <section
          class="screen customize-detail"
          aria-label={`Customize ${providerDisplayName(p().id)}`}
        >
          <Show when={canRenameProvider(p().id, props.renamableProviderIds)}>
            <ProviderNameSection
              settings={props.settings}
              provider={p()}
              catalog={props.catalog}
              onChange={props.onNameChange}
            />
          </Show>
          <For each={['alwaysVisible', 'onDemand'] as const}>
            {(section) => {
              const sectionMetrics = () =>
                p().metrics.filter((metric) => metric.section === section);
              return (
                <div
                  class="metric-section"
                  role="group"
                  aria-label={
                    section === 'alwaysVisible' ? 'Always Visible metrics' : 'On Demand metrics'
                  }
                >
                  <h2>{section === 'alwaysVisible' ? 'Always Visible' : 'On Demand'}</h2>
                  <div class="metric-list" role="list">
                    <Show when={sectionMetrics().length === 0}>
                      <div
                        class="empty-drop-zone"
                        role="listitem"
                        data-reorder-group={`customize-metrics:${p().id}`}
                        data-reorder-id={`section:${section}`}
                      >
                        Drag metrics here
                      </div>
                    </Show>
                    <For each={sectionMetrics().map((metric) => metric.id)}>
                      {(metricId) => {
                        const metric = () => p().metrics.find((item) => item.id === metricId)!;
                        const metricRef = createPointerReorderRef(() => ({
                          id: metricId,
                          group: `customize-metrics:${p().id}`,
                          label: metricDefinition(metricId)?.label ?? metricId,
                          gripOnly: true,
                          touchGripOnly: true,
                          onReorder: (targetId) => {
                            if (targetId.startsWith('section:')) {
                              moveIntoSection(metricId, targetId.slice(8) as MetricSection);
                              return;
                            }
                            const target = p().metrics.find((item) => item.id === targetId);
                            if (target) reorder(metricId, target, target.section);
                          },
                          onStart: props.onReorderStart,
                          onEnd: props.onReorderEnd,
                        }));
                        return (
                          <div
                            role="listitem"
                            class={['customize-metric-row', { disabled: !metric().enabled }]}
                            data-reorder-group={`customize-metrics:${p().id}`}
                            data-reorder-id={metricId}
                            ref={metricRef}
                          >
                            <span
                              class="reorder-grip"
                              data-reorder-handle
                              data-reorder-touch-handle
                              role="button"
                              tabindex={0}
                              aria-label={`Move ${metricDefinition(metricId)?.label ?? metricId}`}
                              aria-describedby="reorder-instructions"
                              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                            >
                              <Icon name="grip-lines" size={16} strokeWidth={2} />
                            </span>
                            <span class="customize-metric-name">
                              {metricDefinition(metricId)?.label ?? metricId}
                            </span>
                            <span class="customize-metric-pin-slot">
                              <Show when={metricDefinition(metricId)?.pinnable}>
                                <button
                                  class={['pin-button', { pinned: metric().pinned }]}
                                  type="button"
                                  aria-label={`${metric().pinned ? 'Unpin' : 'Pin'} ${metricDefinition(metricId)?.label}`}
                                  onClick={(event) => togglePin(metric(), event.currentTarget)}
                                >
                                  <Icon
                                    name={metric().pinned ? 'star-filled' : 'star'}
                                    size={15}
                                    strokeWidth={1.7}
                                  />
                                </button>
                              </Show>
                            </span>
                            <label class="switch">
                              <input
                                aria-label={`Show ${metricDefinition(metricId)?.label ?? metricId}`}
                                type="checkbox"
                                checked={metric().enabled}
                                onChange={(event) =>
                                  updateMetric({
                                    ...metric(),
                                    enabled: event.currentTarget.checked,
                                  })
                                }
                              />
                              <span></span>
                            </label>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </div>
              );
            }}
          </For>
          <ProviderApiKeySection providerId={p().id} providerName={providerDisplayName(p().id)} />
          <Show when={message()}>
            <div
              class={['customization-pill', { denied: messageKind() === 'denied' }]}
              role="status"
            >
              <Icon
                name={messageKind() === 'denied' ? 'about' : 'check'}
                size={15}
                strokeWidth={2.2}
              />
              {message()}
            </div>
          </Show>
        </section>
      )}
    </Show>
  );
}
