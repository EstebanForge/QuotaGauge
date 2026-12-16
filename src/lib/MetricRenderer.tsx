import { Match, Switch } from 'solid-js';
import type { ProviderCatalogIndex } from './metrics';
import QuotaMetric from './QuotaMetric';
import StatusMetric from './StatusMetric';
import ValueMetric from './ValueMetric';
import type { AppSettings, MetricLayout, ProviderSnapshot } from './types';

interface Props {
  layout: MetricLayout;
  snapshot: ProviderSnapshot;
  settings: AppSettings;
  now: number;
  catalog: ProviderCatalogIndex;
  onSettingsChange: (settings: AppSettings) => void;
}

export default function MetricRenderer(props: Props) {
  const definition = () => props.catalog.metric(props.layout.id);
  const quota = () => {
    const source = definition()?.source;
    if (source?.kind !== 'quota' && source?.kind !== 'quotaOrValue') return undefined;
    return props.snapshot.quotas.find((item) => item.id === source.sourceId);
  };
  const isSessionWindow = () => {
    const source = definition()?.source;
    return (
      (source?.kind === 'quota' || source?.kind === 'quotaOrValue') && Boolean(source.sessionWindow)
    );
  };
  const valueMetric = () => {
    const source = definition()?.source;
    if (source?.kind !== 'value' && source?.kind !== 'quotaOrValue') return null;
    return props.snapshot.valueMetrics.find((item) => item.id === source.sourceId) ?? null;
  };
  const statusMetric = () => {
    const source = definition()?.source;
    if (source?.kind !== 'status') return null;
    return props.snapshot.statusMetrics.find((item) => item.id === source.sourceId) ?? null;
  };

  return (
    <Switch>
      <Match
        when={
          (definition()?.source.kind === 'quota' || definition()?.source.kind === 'quotaOrValue') &&
          quota()
        }
      >
        {(q) => (
          <QuotaMetric
            quota={q()}
            now={props.now}
            usageDisplay={props.settings.usageDisplay}
            resetDisplay={props.settings.resetDisplay}
            timeFormat={props.settings.timeFormat}
            alwaysShowPacing={props.settings.alwaysShowPacing}
            isSessionWindow={isSessionWindow()}
            onToggleUsage={() =>
              props.onSettingsChange({
                ...props.settings,
                usageDisplay: props.settings.usageDisplay === 'used' ? 'left' : 'used',
              })
            }
            onToggleReset={() =>
              props.onSettingsChange({
                ...props.settings,
                resetDisplay: props.settings.resetDisplay === 'countdown' ? 'exact' : 'countdown',
              })
            }
          />
        )}
      </Match>
      <Match when={definition()?.source.kind === 'quotaOrValue' && valueMetric()}>
        {(vm) => (
          <ValueMetric
            label={definition()!.label}
            metric={vm()}
            now={props.now}
            resetDisplay={props.settings.resetDisplay}
            timeFormat={props.settings.timeFormat}
          />
        )}
      </Match>
      <Match
        when={definition()?.source.kind === 'quota' || definition()?.source.kind === 'quotaOrValue'}
      >
        <section class="metric metric--no-data" aria-label={`${definition()!.label} quota`}>
          <div class="metric__heading">
            <h2>{definition()!.label}</h2>
          </div>
          <div class="meter-shell">
            <div
              class="meter"
              role="progressbar"
              aria-label={`${definition()!.label} used`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={0}
            ></div>
          </div>
          <div class="metric__reading">
            <span>No data</span>
            <span>Reset unavailable</span>
          </div>
        </section>
      </Match>
      <Match when={definition()?.source.kind === 'status'}>
        <StatusMetric label={definition()!.label} metric={statusMetric()} />
      </Match>
      <Match when={definition()?.source.kind === 'value'}>
        <ValueMetric
          label={definition()!.label}
          metric={valueMetric()}
          now={props.now}
          resetDisplay={props.settings.resetDisplay}
          timeFormat={props.settings.timeFormat}
        />
      </Match>
    </Switch>
  );
}
