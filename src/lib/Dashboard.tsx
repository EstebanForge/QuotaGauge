import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  flush,
  onSettled,
  untrack,
} from 'solid-js';
import { animateSlideExpand, createFlipTracker, springMotion } from './motion';
import { createPointerReorderRef } from './reorderRef';
import ProviderIcon from './ProviderIcon';
import ProviderLinks from './ProviderLinks';
import ProviderNoticeRow from './ProviderNoticeRow';
import Icon from './Icon';
import UpdateBanner from './UpdateBanner';
import type { UpdateController } from './updateController';
import MetricRenderer from './MetricRenderer';
import type { ProviderCatalogIndex } from './metrics';
import { canRenameProvider } from './providerNames';
import type {
  AppSettings,
  MetricLayout,
  ProviderLayout,
  ProviderSnapshot,
  UsageViewState,
} from './types';

interface Props {
  viewState: UsageViewState;
  settings: AppSettings;
  now: number;
  catalog: ProviderCatalogIndex;
  renamableProviderIds: string[];
  onSettingsChange: (settings: AppSettings) => void;
  onCustomizationChange: (settings: AppSettings) => void;
  onReorderStart: () => void;
  onReorderEnd: (moved: boolean, cancelled?: boolean) => void;
  onCustomize: () => void;
  onOpenProviderCustomize: (providerId: string) => void;
  onRenameProvider: (providerId: string) => void;
  onShare: (providerId: string) => void;
  onRefresh: (providerId: string) => void | Promise<void>;
  onOpenProviderLink: (providerId: string, linkIndex: number) => void;
  onContentMorph: () => void;
  reducedMotion: boolean;
  updates: UpdateController;
}

type ContextMenu =
  | { kind: 'provider'; id: string; x: number; y: number }
  | { kind: 'metric'; providerId: string; metricId: string; x: number; y: number };

export default function Dashboard(props: Props) {
  const metricDefinition = (id: string) => props.catalog.metric(id);
  const providerDisplayName = (id: string) =>
    props.catalog.displayName(id, props.settings.providerNames);

  function emptyProviderSnapshot(providerId: string): ProviderSnapshot {
    return {
      providerId,
      plan: null,
      quotas: [],
      valueMetrics: [],
      statusMetrics: [],
      notices: [],
      warnings: [],
      refreshedAt: '1970-01-01T00:00:00.000Z',
    };
  }

  async function retryProvider(event: MouseEvent, providerId: string, refreshing: boolean) {
    if (refreshing) return;
    const button = event.currentTarget as HTMLButtonElement;
    const providerSection = button.closest<HTMLElement>('.provider-section');
    await props.onRefresh(providerId);
    flush();
    if (!button.isConnected) providerSection?.focus({ preventScroll: true });
  }

  const [contextMenu, setContextMenu] = createSignal<ContextMenu | null>(null);
  const providerMenu = () => {
    const menu = contextMenu();
    return menu?.kind === 'provider' ? menu : null;
  };
  const metricMenu = () => {
    const menu = contextMenu();
    return menu?.kind === 'metric' ? menu : null;
  };
  const [demandMorphing, setDemandMorphing] = createSignal(false);
  let demandMorphTimer: ReturnType<typeof setTimeout> | undefined;

  const enabledProviders = createMemo(() =>
    props.settings.providers.filter(
      (provider) => provider.enabled && props.catalog.provider(provider.id),
    ),
  );

  const enabledProviderIds = createMemo(() => enabledProviders().map((provider) => provider.id));
  let dashboardShellParent: HTMLElement | undefined = undefined;
  const providerFlip = createFlipTracker(
    () => dashboardShellParent,
    '.provider-section[data-reorder-group="dashboard-providers"]',
  );
  createEffect(
    () => enabledProviderIds().join(','),
    (_, prev) => {
      if (prev === undefined) providerFlip.snapshot();
      else providerFlip.animate(untrack(() => props.reducedMotion || demandMorphing()));
    },
  );

  function providerEntry(providerId: string) {
    const provider = enabledProviders().find((item) => item.id === providerId)!;
    const state = props.viewState.providers[providerId];
    return {
      provider,
      state,
      snapshot: state?.snapshot ?? emptyProviderSnapshot(providerId),
      alwaysMetrics: provider.metrics.filter(
        (metric) => metric.enabled && metric.section === 'alwaysVisible',
      ),
      demandMetrics: provider.metrics.filter(
        (metric) => metric.enabled && metric.section === 'onDemand',
      ),
      links: props.catalog.provider(providerId)?.links ?? [],
    };
  }

  function commitProvider(next: ProviderLayout, onChange: (settings: AppSettings) => void) {
    onChange({
      ...props.settings,
      providers: props.settings.providers.map((item) => (item.id === next.id ? next : item)),
    });
  }

  function updateProvider(next: ProviderLayout) {
    commitProvider(next, props.onCustomizationChange);
  }

  function updateProviderView(next: ProviderLayout) {
    commitProvider(next, props.onSettingsChange);
  }

  function toggleDemandMetrics(provider: ProviderLayout) {
    window.clearTimeout(demandMorphTimer);
    const active = !props.reducedMotion;
    setDemandMorphing(active);
    if (active) {
      demandMorphTimer = window.setTimeout(
        () => setDemandMorphing(false),
        springMotion(false).duration + 34,
      );
    }
    props.onContentMorph();
    updateProviderView({ ...provider, expanded: !provider.expanded });
  }

  onSettled(() => {
    const closeMenu = () => setContextMenu(null);
    window.addEventListener('click', closeMenu);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.clearTimeout(demandMorphTimer);
    };
  });

  function reorderProvider(draggedId: string, targetId: string) {
    if (draggedId === targetId) return;
    const enabled = props.settings.providers.filter((provider) => provider.enabled);
    const from = enabled.findIndex((provider) => provider.id === draggedId);
    const to = enabled.findIndex((provider) => provider.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = enabled.splice(from, 1);
    enabled.splice(to, 0, moved);
    const providers = [
      ...enabled,
      ...props.settings.providers.filter((provider) => !provider.enabled),
    ];
    props.onCustomizationChange({ ...props.settings, providers });
  }

  function reorderMetric(
    draggedMetricId: string,
    providerId: string,
    targetMetricId: string,
    targetSection: MetricLayout['section'],
  ) {
    const provider = props.settings.providers.find((item) => item.id === providerId);
    if (!provider || draggedMetricId === targetMetricId) return;
    const metrics = [...provider.metrics];
    const from = metrics.findIndex((metric) => metric.id === draggedMetricId);
    const to = metrics.findIndex((metric) => metric.id === targetMetricId);
    if (from < 0 || to < 0) return;
    const [source] = metrics.splice(from, 1);
    const moved = { ...source, section: targetSection };
    metrics.splice(to, 0, moved);
    updateProvider({ ...provider, metrics });
  }

  function reorderMetricToTarget(
    draggedMetricId: string,
    providerId: string,
    targetMetricId: string,
  ) {
    if (targetMetricId === 'section:onDemand') {
      moveMetricIntoSection(draggedMetricId, providerId, 'onDemand');
      return;
    }
    const target = props.settings.providers
      .find((provider) => provider.id === providerId)
      ?.metrics.find((metric) => metric.id === targetMetricId);
    if (target) reorderMetric(draggedMetricId, providerId, targetMetricId, target.section);
  }

  function moveMetricIntoSection(
    draggedMetricId: string,
    providerId: string,
    section: MetricLayout['section'],
  ) {
    const provider = props.settings.providers.find((item) => item.id === providerId);
    if (!provider) return;
    const metrics = [...provider.metrics];
    const from = metrics.findIndex((metric) => metric.id === draggedMetricId);
    if (from < 0) return;
    const [source] = metrics.splice(from, 1);
    const lastInSection = metrics.reduce(
      (last, metric, index) => (metric.section === section ? index : last),
      -1,
    );
    const insertAt =
      lastInSection >= 0 ? lastInSection + 1 : section === 'alwaysVisible' ? 0 : metrics.length;
    metrics.splice(insertAt, 0, { ...source, section });
    updateProvider({ ...provider, metrics });
  }

  function openProviderMenu(event: MouseEvent, providerId: string) {
    event.preventDefault();
    const focusFirstItem = event.button !== 2;
    const provider = props.settings.providers.find((item) => item.id === providerId);
    const menuHeight =
      provider && canRenameProvider(provider.id, props.renamableProviderIds) ? 204 : 174;
    setContextMenu({
      kind: 'provider',
      id: providerId,
      x: Math.max(6, Math.min(event.clientX, window.innerWidth - 196)),
      y: Math.max(6, Math.min(event.clientY, window.innerHeight - menuHeight)),
    });
    queueMicrotask(() => focusContextMenu(focusFirstItem));
  }

  function openMetricMenu(event: MouseEvent, providerId: string, metricId: string) {
    event.preventDefault();
    event.stopPropagation();
    const focusFirstItem = event.button !== 2;
    setContextMenu({
      kind: 'metric',
      providerId,
      metricId,
      x: Math.max(6, Math.min(event.clientX, window.innerWidth - 196)),
      y: Math.max(6, Math.min(event.clientY, window.innerHeight - 154)),
    });
    queueMicrotask(() => focusContextMenu(focusFirstItem));
  }

  function focusContextMenu(focusFirstItem: boolean) {
    const menu = document.querySelector<HTMLElement>('.context-menu');
    if (focusFirstItem) menu?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    else menu?.focus({ preventScroll: true });
  }

  function handleContextMenuKey(event: KeyboardEvent) {
    const menu = event.currentTarget as HTMLElement;
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu(null);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || items.length === 0) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : event.key === 'ArrowDown'
            ? current < 0
              ? 0
              : (current + 1) % items.length
            : current < 0
              ? items.length - 1
              : (current - 1 + items.length) % items.length;
    items[next].focus();
  }

  function patchMetric(providerId: string, metricId: string, patch: Partial<MetricLayout>) {
    const provider = props.settings.providers.find((item) => item.id === providerId);
    if (!provider) return;
    updateProvider({
      ...provider,
      metrics: provider.metrics.map((metric) =>
        metric.id === metricId ? { ...metric, ...patch } : metric,
      ),
    });
    setContextMenu(null);
  }

  function hideProvider(providerId: string) {
    const provider = props.settings.providers.find((item) => item.id === providerId);
    if (provider) updateProvider({ ...provider, enabled: false });
    setContextMenu(null);
  }

  function dismissDetection() {
    props.onSettingsChange({ ...props.settings, detectionNoticeDismissed: true });
  }

  function stalenessTooltip(refreshedAt: string) {
    const elapsedSeconds = Math.max(0, Math.floor((props.now - Date.parse(refreshedAt)) / 1000));
    if (!Number.isFinite(elapsedSeconds)) return 'Last update time unavailable';
    if (elapsedSeconds < 60) return 'Last updated moments ago';
    const minutes = Math.floor(elapsedSeconds / 60);
    if (minutes < 60) return `Last updated ${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return `Last updated ${hours}h${remainingMinutes ? ` ${remainingMinutes}m` : ''} ago`;
  }

  function MetricRowInner(rowProps: { metric: MetricLayout; snapshot: ProviderSnapshot }) {
    return (
      <>
        <button
          class="metric-reorder-handle"
          data-reorder-handle
          data-reorder-touch-handle
          type="button"
          aria-label={`Move ${metricDefinition(rowProps.metric.id)?.label ?? rowProps.metric.id}`}
          aria-describedby="reorder-instructions"
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        >
          <Icon name="grip-lines" size={13} strokeWidth={2} />
        </button>
        <MetricRenderer
          layout={rowProps.metric}
          snapshot={rowProps.snapshot}
          settings={props.settings}
          now={props.now}
          catalog={props.catalog}
          onSettingsChange={props.onSettingsChange}
        />
      </>
    );
  }

  return (
    <>
      <UpdateBanner
        updates={props.updates}
        settings={props.settings}
        onChange={props.onSettingsChange}
      />

      <Show when={!props.settings.detectionNoticeDismissed}>
        <section class="detection-card">
          <div>
            <strong>Welcome to QuotaGauge</strong>
            <span>
              We set you up with the AI tools found on your computer. Add or hide providers any
              time.
            </span>
          </div>
          <button type="button" onClick={() => props.onCustomize()}>
            Open Customize
          </button>
          <button class="dismiss" type="button" aria-label="Dismiss" onClick={dismissDetection}>
            <Icon name="close" size={10} strokeWidth={2.2} />
          </button>
        </section>
      </Show>

      <For each={enabledProviderIds()}>
        {(providerId) => {
          const entry = createMemo(() => providerEntry(providerId));
          let providerSection: HTMLElement | undefined = undefined;
          const metricFlip = createFlipTracker(() => providerSection, '.metric-context-target');
          createEffect(
            () =>
              [...entry().alwaysMetrics, ...entry().demandMetrics]
                .map((metric) => metric.id)
                .join(','),
            (_, prev) => {
              if (prev === undefined) metricFlip.snapshot();
              else metricFlip.animate(untrack(() => props.reducedMotion || demandMorphing()));
            },
          );
          const providerRef = createPointerReorderRef(() => ({
            id: providerId,
            group: 'dashboard-providers',
            label: providerDisplayName(providerId),
            gripOnly: true,
            touchGripOnly: true,
            onReorder: (targetId) => reorderProvider(providerId, targetId),
            onStart: props.onReorderStart,
            onEnd: props.onReorderEnd,
          }));
          return (
            <div
              ref={(el) => {
                dashboardShellParent ??= el.parentElement ?? undefined;
              }}
              class={[
                'provider-reorder-shell',
                { 'provider-reorder-shell--content-morph': demandMorphing() },
              ]}
            >
              <section
                class="provider-section"
                data-provider-id={providerId}
                data-reorder-group="dashboard-providers"
                data-reorder-id={providerId}
                role="group"
                tabindex={-1}
                aria-label={`${providerDisplayName(providerId)} provider`}
                ref={(el) => {
                  providerSection = el;
                  providerRef(el);
                }}
                onContextMenu={(event) => openProviderMenu(event, providerId)}
              >
                <header
                  class="provider-header"
                  data-reorder-handle
                  role="group"
                  aria-label={`Drag ${providerDisplayName(providerId)} to reorder`}
                >
                  <span
                    class="drag-grip"
                    data-reorder-handle
                    data-reorder-touch-handle
                    role="button"
                    tabindex={0}
                    aria-label={`Move ${providerDisplayName(providerId)}`}
                    aria-describedby="reorder-instructions"
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  >
                    <Icon name="grip-dots" size={13} />
                  </span>
                  <h2>{providerDisplayName(providerId)}</h2>
                  <Show when={entry().snapshot.plan}>
                    {(plan) => <span class="plan">{plan()}</span>}
                  </Show>
                  <Show when={entry().state?.snapshot && entry().state?.stale}>
                    <span
                      class="status-badge"
                      data-tooltip={stalenessTooltip(entry().snapshot.refreshedAt)}
                    >
                      Outdated
                      <span class="sr-only">
                        . {stalenessTooltip(entry().snapshot.refreshedAt)}
                      </span>
                    </span>
                  </Show>
                  <span
                    class={[
                      'provider-status-slot',
                      {
                        active: Boolean(
                          entry().state?.refreshing ||
                          entry().state?.error ||
                          entry().snapshot.warnings.length > 0,
                        ),
                      },
                    ]}
                  >
                    <Show
                      when={entry().state?.refreshing}
                      fallback={
                        <Show
                          when={entry().state?.error}
                          fallback={
                            <Show when={entry().snapshot.warnings.length > 0}>
                              <span
                                class="provider-warning"
                                role="status"
                                data-tooltip={entry().snapshot.warnings.join('\n')}
                                aria-label={entry().snapshot.warnings.join(' ')}
                              >
                                <Icon name="warning" size={12} strokeWidth={2} />
                                <span class="sr-only">{entry().snapshot.warnings.join(' ')}</span>
                              </span>
                            </Show>
                          }
                        >
                          {(err) => (
                            <span class="provider-warning" data-tooltip={err()} aria-hidden="true">
                              <Icon name="warning" size={12} strokeWidth={2} />
                            </span>
                          )}
                        </Show>
                      }
                    >
                      <span class="provider-refreshing" aria-label="Refreshing">
                        <Icon name="refresh" size={12} strokeWidth={2} />
                      </span>
                    </Show>
                  </span>
                  <span class="provider-mark">
                    <ProviderIcon providerId={providerId} size={17} />
                  </span>
                </header>
                <section
                  class="provider-card"
                  aria-label={`${providerDisplayName(providerId)} usage`}
                  aria-busy={entry().state?.refreshing ? 'true' : undefined}
                >
                  <For each={entry().snapshot.notices}>
                    {(notice) => <ProviderNoticeRow notice={notice} />}
                  </For>
                  <Show when={entry().state?.error ? entry().state : null}>
                    {(errState) => (
                      <div class="provider-error-row">
                        <span class="provider-error-row__icon" aria-hidden="true">
                          <Icon name="warning" size={12} strokeWidth={2} />
                        </span>
                        <span class="provider-error-row__message" role="alert">
                          {errState().error}
                        </span>
                        <span class="provider-error-row__actions">
                          <Show
                            when={
                              props.catalog.supportsApiKeyConfiguration(providerId) &&
                              (errState().errorKind === 'authentication' ||
                                errState().errorKind === 'permission' ||
                                errState().errorKind === 'credentialStorage')
                            }
                          >
                            <button
                              type="button"
                              aria-label={`Configure ${providerDisplayName(providerId)}`}
                              onClick={() => props.onOpenProviderCustomize(providerId)}
                            >
                              Configure
                            </button>
                          </Show>
                          <button
                            type="button"
                            aria-label={`${errState().refreshing ? 'Retrying' : 'Retry'} ${providerDisplayName(providerId)}`}
                            aria-disabled={errState().refreshing ? 'true' : 'false'}
                            onClick={(event) =>
                              void retryProvider(event, providerId, errState().refreshing)
                            }
                          >
                            {errState().refreshing ? 'Retrying…' : 'Retry'}
                          </button>
                        </span>
                      </div>
                    )}
                  </Show>
                  <For each={entry().alwaysMetrics.map((m) => m.id)}>
                    {(metricId) => {
                      const metric = () => entry().alwaysMetrics.find((m) => m.id === metricId)!;
                      const metricRef = createPointerReorderRef(() => ({
                        id: metricId,
                        group: `dashboard-metrics:${providerId}`,
                        label: metricDefinition(metricId)?.label ?? metricId,
                        touchGripOnly: true,
                        onReorder: (targetId) =>
                          reorderMetricToTarget(metricId, providerId, targetId),
                        onStart: props.onReorderStart,
                        onEnd: props.onReorderEnd,
                      }));
                      return (
                        <div
                          class={[
                            'metric-context-target',
                            { 'metric-context-target--content-morph': demandMorphing() },
                          ]}
                          data-reorder-group={`dashboard-metrics:${providerId}`}
                          data-reorder-id={metricId}
                          role="group"
                          aria-label={`${metricDefinition(metricId)?.label ?? metricId} options`}
                          ref={metricRef}
                          onContextMenu={(event) => openMetricMenu(event, providerId, metricId)}
                        >
                          <MetricRowInner metric={metric()} snapshot={entry().snapshot} />
                        </div>
                      );
                    }}
                  </For>
                  <Show when={entry().demandMetrics.length > 0 || entry().links.length > 0}>
                    <button
                      class="demand-divider"
                      data-reorder-group={`dashboard-metrics:${providerId}`}
                      data-reorder-id="section:onDemand"
                      type="button"
                      aria-expanded={entry().provider.expanded ? 'true' : 'false'}
                      aria-label={entry().provider.expanded ? 'Show less' : 'Show more'}
                      onClick={() => toggleDemandMetrics(entry().provider)}
                    >
                      <Icon
                        name={entry().provider.expanded ? 'chevron-up' : 'chevron-down'}
                        size={10}
                        strokeWidth={2.2}
                      />
                    </button>
                    <Show when={entry().provider.expanded}>
                      <div
                        class="demand-metrics"
                        ref={(el) => animateSlideExpand(el, props.reducedMotion)}
                      >
                        <For each={entry().demandMetrics.map((m) => m.id)}>
                          {(metricId) => {
                            const metric = () =>
                              entry().demandMetrics.find((m) => m.id === metricId)!;
                            const metricRef = createPointerReorderRef(() => ({
                              id: metricId,
                              group: `dashboard-metrics:${providerId}`,
                              label: metricDefinition(metricId)?.label ?? metricId,
                              touchGripOnly: true,
                              onReorder: (targetId) =>
                                reorderMetricToTarget(metricId, providerId, targetId),
                              onStart: props.onReorderStart,
                              onEnd: props.onReorderEnd,
                            }));
                            return (
                              <div
                                class={[
                                  'metric-context-target',
                                  { 'metric-context-target--content-morph': demandMorphing() },
                                ]}
                                data-reorder-group={`dashboard-metrics:${providerId}`}
                                data-reorder-id={metricId}
                                role="group"
                                aria-label={`${metricDefinition(metricId)?.label ?? metricId} options`}
                                ref={metricRef}
                                onContextMenu={(event) =>
                                  openMetricMenu(event, providerId, metricId)
                                }
                              >
                                <MetricRowInner metric={metric()} snapshot={entry().snapshot} />
                              </div>
                            );
                          }}
                        </For>
                        <Show when={entry().links.length > 0}>
                          <ProviderLinks
                            links={entry().links}
                            onOpen={(linkIndex) => props.onOpenProviderLink(providerId, linkIndex)}
                          />
                        </Show>
                      </div>
                    </Show>
                  </Show>
                </section>
              </section>
            </div>
          );
        }}
      </For>

      <Show
        when={(() => {
          const pm = providerMenu();
          if (!pm) return null;
          const menuProvider = props.settings.providers.find((provider) => provider.id === pm.id);
          return menuProvider ? { menu: pm, provider: menuProvider } : null;
        })()}
      >
        {(data) => (
          <div
            class="context-menu"
            style={{ left: `${data().menu.x}px`, top: `${data().menu.y}px` }}
            role="menu"
            tabindex={-1}
            onKeyDown={handleContextMenuKey}
          >
            <button
              class="danger"
              type="button"
              role="menuitem"
              onClick={() => hideProvider(data().provider.id)}
            >
              <Icon name="power" size={15} />
              Hide {providerDisplayName(data().provider.id)}
            </button>
            <hr />
            <button
              type="button"
              role="menuitem"
              onClick={() => props.onRefresh(data().provider.id)}
            >
              <Icon name="refresh" size={15} />
              Refresh {providerDisplayName(data().provider.id)}
            </button>
            <Show when={canRenameProvider(data().provider.id, props.renamableProviderIds)}>
              <button
                type="button"
                role="menuitem"
                onClick={() => props.onRenameProvider(data().provider.id)}
              >
                <Icon name="edit" size={15} />
                Rename…
              </button>
            </Show>
            <button
              type="button"
              role="menuitem"
              onClick={() => props.onOpenProviderCustomize(data().provider.id)}
            >
              <Icon name="sliders" size={15} />
              Customize…
            </button>
            <hr />
            <button type="button" role="menuitem" onClick={() => props.onShare(data().provider.id)}>
              <Icon name="share" size={15} />
              Share Screenshot
            </button>
          </div>
        )}
      </Show>

      <Show
        when={(() => {
          const mm = metricMenu();
          if (!mm) return null;
          const metricProvider = props.settings.providers.find(
            (provider) => provider.id === mm.providerId,
          );
          const menuMetric = metricProvider?.metrics.find((metric) => metric.id === mm.metricId);
          return metricProvider && menuMetric
            ? { menu: mm, provider: metricProvider, metric: menuMetric }
            : null;
        })()}
      >
        {(data) => (
          <div
            class="context-menu"
            style={{ left: `${data().menu.x}px`, top: `${data().menu.y}px` }}
            role="menu"
            tabindex={-1}
            onKeyDown={handleContextMenuKey}
          >
            <button
              class="danger"
              type="button"
              role="menuitem"
              onClick={() => patchMetric(data().provider.id, data().metric.id, { enabled: false })}
            >
              <Icon name="power" size={15} />
              Hide
            </button>
            <Show when={metricDefinition(data().metric.id)?.pinnable}>
              <button
                type="button"
                role="menuitem"
                disabled={
                  !data().metric.pinned &&
                  data().provider.metrics.filter((metric) => metric.pinned).length >= 2
                }
                onClick={() =>
                  patchMetric(data().provider.id, data().metric.id, {
                    pinned: !data().metric.pinned,
                  })
                }
              >
                <Icon name={data().metric.pinned ? 'star-filled' : 'star'} size={15} />
                {data().metric.pinned ? 'Unstar' : 'Star for menu bar'}
              </button>
            </Show>
            <hr />
            <button
              type="button"
              role="menuitem"
              onClick={() => props.onRefresh(data().provider.id)}
            >
              <Icon name="refresh" size={15} />
              Refresh {providerDisplayName(data().provider.id)}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => props.onOpenProviderCustomize(data().provider.id)}
            >
              <Icon name="sliders" size={15} />
              Customize…
            </button>
          </div>
        )}
      </Show>

      <Show when={enabledProviders().length === 0}>
        <section class="empty-dashboard">
          <span>Turn on Customize to choose what to show.</span>
        </section>
      </Show>
    </>
  );
}
