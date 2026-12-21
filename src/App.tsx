import {
  For,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  flush,
  onSettled,
  untrack,
} from 'solid-js';
import { getVersion } from '@tauri-apps/api/app';
import {
  dismissMainWindow,
  getBootstrapState,
  getLogPath,
  onMainWindowHidden,
  onOpenScreen,
  onSettingsState,
  onUpdateProgress,
  onUsageState,
  openLogFolder as openSystemLogFolder,
  openNotificationSettings as openSystemNotificationSettings,
  openProjectWebsite as openProjectWebsiteCommand,
  openProviderLink as openProviderLinkCommand,
  quitApplication,
  refreshProviderUsage,
  refreshUsage,
  requestNotificationPermission,
  resetAllSettings as resetAllSettingsCommand,
  resetCustomization as resetCustomizationCommand,
  resetProviderCustomization as resetProviderCustomizationCommand,
} from './lib/backend';
import CustomizeProviderDetail from './lib/CustomizeProviderDetail';
import CustomizeProviderList from './lib/CustomizeProviderList';
import ConfirmationSheet from './lib/ConfirmationSheet';
import { restoreCustomization } from './lib/customizationHistory';
import Dashboard from './lib/Dashboard';
import Icon from './lib/Icon';
import { createListenerRegistry } from './lib/listenerRegistry';
import { emptyProviderCatalog, ProviderCatalogIndex } from './lib/metrics';
import { springMotion } from './lib/motion';
import { animateHorizontalPage, shouldSlideBetweenScreens } from './lib/pageTransition';
import QuotaGaugeMark from './lib/QuotaGaugeMark';
import { desktopPlatform, shortcutLabels } from './lib/platform';
import { withProviderName } from './lib/providerNames';
import RenameProviderSheet from './lib/RenameProviderSheet';
import { createShareController } from './lib/shareController';
import { isProviderScreen, providerIdFromScreen, type AppScreen } from './lib/screens';
import { buildProviderShareRows, renderProviderShareCard } from './lib/shareCard';
import SettingsScreen from './lib/SettingsScreen';
import { SettingsController } from './lib/settingsController';
import type { AppSettings, UsageViewState } from './lib/types';
import { nextUpdateLabel, UpdateController } from './lib/updateController';
import { automaticUpdateDelay, UPDATE_CHECK_INTERVAL_MS } from './lib/updateSchedule';
import { createWindowController } from './lib/windowController';

type Screen = AppScreen;
type Overlay =
  | { kind: 'about' }
  | { kind: 'provider-reset' }
  | { kind: 'settings-reset' }
  | { kind: 'rename'; id: string; initialValue: string };

export default function App() {
  const [appVersion, setAppVersion] = createSignal('');
  const emptyView: UsageViewState = { providers: {} };

  const [viewState, setViewState] = createSignal<UsageViewState>(emptyView);
  const [catalog, setCatalog] = createSignal<ProviderCatalogIndex>(emptyProviderCatalog);
  const [screen, setScreen] = createSignal<Screen>('dashboard');
  const [now, setNow] = createSignal(Date.now());
  const [settingsError, setSettingsError] = createSignal<string | null>(null);
  const [automaticUpdatesReady, setAutomaticUpdatesReady] = createSignal(false);
  const [systemReducedMotion, setSystemReducedMotion] = createSignal(false);
  const [customizationHistory, setCustomizationHistory] = createSignal<AppSettings[]>([]);
  let customizationGestureStart: AppSettings | null = null;
  const [reordering, setReordering] = createSignal(false);
  const [overlay, setOverlay] = createSignal<Overlay | null>(null);
  const [resettingCustomization, setResettingCustomization] = createSignal(false);
  const [resettingAllSettings, setResettingAllSettings] = createSignal(false);
  const [resettingProviderId, setResettingProviderId] = createSignal<string | null>(null);

  const showAbout = () => overlay()?.kind === 'about';
  const resetConfirmationOpen = () => overlay()?.kind === 'provider-reset';
  const settingsResetConfirmationOpen = () => overlay()?.kind === 'settings-reset';
  const renameCard = () => {
    const o = overlay();
    return o?.kind === 'rename' ? o : null;
  };

  let aboutTrigger: HTMLElement | null = null;
  let aboutCloseButton: HTMLButtonElement | undefined = undefined;
  let aboutWebsiteButton: HTMLButtonElement | undefined = undefined;
  let backButton: HTMLButtonElement | undefined = undefined;
  let pageElement: HTMLDivElement | undefined = undefined;
  let slideDirection = 1;
  let slidePageTransition = true;
  const [shareMenuOpen, setShareMenuOpen] = createSignal(false);
  let optionsMenuElement: HTMLDetailsElement | undefined = undefined;
  let shareMenuElement: HTMLDetailsElement | undefined = undefined;

  const providerStates = createMemo(() => Object.values(viewState().providers));
  const anyRefreshing = createMemo(() => providerStates().some((state) => state.refreshing));
  const lastFullRefresh = () => viewState().lastFullRefreshAt ?? undefined;
  const platform = desktopPlatform();
  const shortcuts = shortcutLabels(platform);
  const settingsController = new SettingsController((message) => setSettingsError(message));
  const settingsState = () => settingsController.state;
  const reducedMotion = () =>
    systemReducedMotion() || Boolean(settingsState()?.settings.reduceAnimations);
  const floatingWindow = () => Boolean(settingsState()) && !settingsState()!.trayAvailable;
  const providerDisplayName = (id: string) =>
    catalog().displayName(id, settingsState()?.settings.providerNames);

  const updates = new UpdateController();
  const share = createShareController();
  const windowController = createWindowController({
    screen: () => screen(),
    refreshing: () => anyRefreshing(),
    reordering: () => reordering(),
    floating: () => floatingWindow(),
    reducedMotion: () => reducedMotion(),
    initialResizeEdge: platform === 'windows' ? 'top' : 'bottom',
    onError: (message) => setSettingsError(message),
  });

  createEffect(
    () => ({
      reduced: reducedMotion(),
      state: settingsState(),
    }),
    ({ reduced, state }) => {
      const root = document.documentElement;
      root.toggleAttribute('data-reduced-motion', reduced);
      if (!state) return;
      if (state.settings.theme === 'system') delete root.dataset.theme;
      else root.dataset.theme = state.settings.theme;
      root.dataset.density = state.settings.density;
    },
  );

  createEffect(
    () => Boolean(automaticUpdatesReady() && settingsState()?.settings.autoCheckUpdates),
    (enabled) => {
      if (!enabled) return;
      const lastCheckAt = untrack(() => settingsState()?.settings.lastUpdateCheckAt);
      const delay = automaticUpdateDelay(lastCheckAt ?? null);
      let interval: ReturnType<typeof setInterval> | undefined;
      const timer = setTimeout(() => {
        void checkForUpdates();
        interval = setInterval(() => void checkForUpdates(), UPDATE_CHECK_INTERVAL_MS);
      }, delay);
      return () => {
        clearTimeout(timer);
        if (interval) clearInterval(interval);
      };
    },
  );

  function scheduleWindowFit() {
    windowController.scheduleFit();
  }

  function beginContentMorph() {
    windowController.beginContentMorph();
  }

  function closeMainWindow() {
    resetTransientUi();
    navigate('dashboard');
    void dismissMainWindow();
  }

  function resetTransientUi() {
    closeOptionsMenu();
    setOverlay(null);
    setResettingCustomization(false);
    setResettingAllSettings(false);
    setResettingProviderId(null);
    share.dismiss();
    const content = document.querySelector<HTMLElement>('.content');
    if (content && typeof content.scrollTo === 'function') content.scrollTo({ top: 0 });
    else if (content) content.scrollTop = 0;
  }

  function quitApp() {
    void quitApplication();
  }

  function screenRank(value: Screen) {
    if (isProviderScreen(value)) return 2;
    return value === 'dashboard' ? 0 : 1;
  }

  function navigate(next: Screen) {
    const current = screen();
    if (next === current) return;
    slidePageTransition = shouldSlideBetweenScreens(current, next);
    slideDirection = screenRank(next) >= screenRank(current) ? 1 : -1;
    setScreen(next);
  }

  createEffect(
    () => screen(),
    (_next, prev) => {
      if (prev === undefined || !pageElement) return;
      animateHorizontalPage(pageElement, {
        direction: slideDirection,
        ...springMotion(untrack(() => reducedMotion()) || !slidePageTransition),
      });
    },
  );

  function openProviderCustomization(providerId: string, focusBack = false) {
    navigate(`provider:${providerId}`);
    if (!focusBack) return;
    // Solid 2 defers DOM updates until microtask; flush synchronously so the Back button exists to focus.
    flush();
    backButton?.focus();
  }

  function back() {
    const current = screen();
    if (isProviderScreen(current)) navigate('customize');
    else if (current !== 'dashboard') navigate('dashboard');
    else closeMainWindow();
  }

  function saveSettings(next: AppSettings, options?: { preserveError?: boolean }) {
    if (!options?.preserveError) setSettingsError(null);
    return settingsController.save(next);
  }

  function cloneSettings(value: AppSettings): AppSettings {
    return JSON.parse(JSON.stringify(value)) as AppSettings;
  }

  function saveCustomization(next: AppSettings) {
    const current = settingsState();
    if (!current) return;
    if (customizationGestureStart) {
      settingsController.setDraftSettings(next);
      setSettingsError(null);
      return;
    }
    setCustomizationHistory((prev) => [...prev.slice(-19), cloneSettings(current.settings)]);
    void saveSettings(next);
  }

  function openRenameProvider(providerId: string) {
    const current = settingsState();
    if (!current) return;
    setOverlay({
      kind: 'rename',
      id: providerId,
      initialValue: current.settings.providerNames[providerId] ?? '',
    });
  }

  function closeRenameProvider() {
    const providerId = renameCard()?.id;
    setOverlay(null);
    if (!providerId) return;
    flush();
    const provider = [...document.querySelectorAll<HTMLElement>('[data-provider-id]')].find(
      (element) => element.dataset.providerId === providerId,
    );
    provider?.querySelector<HTMLElement>('[data-reorder-touch-handle]')?.focus();
  }

  function renameProvider(name: string) {
    const current = settingsState();
    const card = renameCard();
    if (!current || !card) return;
    const changed = withProviderName(current.settings, card.id, name);
    if (changed !== current.settings) void saveSettings(changed);
    closeRenameProvider();
  }

  function beginCustomizationGesture() {
    const current = settingsState();
    if (!current) return;
    if (!customizationGestureStart) {
      customizationGestureStart = cloneSettings(current.settings);
      settingsController.beginDraft();
    }
    setReordering(true);
    scheduleWindowFit();
  }

  function endCustomizationGesture(moved: boolean, cancelled = false) {
    const current = settingsState();
    if (!current) {
      settingsController.endDraft();
      return;
    }
    const start = customizationGestureStart;
    const final = current.settings;
    customizationGestureStart = null;
    setReordering(false);
    if (start && moved && cancelled) settingsController.setDraftSettings(start);
    else if (start && moved) {
      setCustomizationHistory((prev) => [...prev.slice(-19), start]);
      void saveSettings(final);
    }
    settingsController.endDraft();
    queueMicrotask(scheduleWindowFit);
  }

  function undoCustomization() {
    const current = settingsState();
    const history = customizationHistory();
    const previous = history.at(-1);
    if (!current || !previous) return;
    setCustomizationHistory(history.slice(0, -1));
    void saveSettings(restoreCustomization(current.settings, previous));
  }

  async function refresh() {
    if (anyRefreshing()) return;
    setViewState((prev) => ({
      ...prev,
      providers: Object.fromEntries(
        Object.entries(prev.providers).map(([id, state]) => [id, { ...state, refreshing: true }]),
      ),
    }));
    try {
      setViewState(await refreshUsage());
    } catch {
      setViewState((prev) => ({
        ...prev,
        providers: Object.fromEntries(
          Object.entries(prev.providers).map(([id, state]) => [
            id,
            { ...state, refreshing: false },
          ]),
        ),
      }));
      setSettingsError('QuotaGauge could not start a provider refresh.');
    }
  }

  async function refreshProvider(providerId: string) {
    const current = viewState().providers[providerId];
    if (!current || current.refreshing) return;
    setViewState((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [providerId]: { ...current, refreshing: true },
      },
    }));
    try {
      setViewState(await refreshProviderUsage(providerId));
    } catch {
      const failed = viewState().providers[providerId];
      if (failed) {
        setViewState((prev) => ({
          ...prev,
          providers: {
            ...prev.providers,
            [providerId]: { ...failed, refreshing: false },
          },
        }));
      }
      setSettingsError(`${providerDisplayName(providerId)} usage could not be refreshed.`);
    }
  }

  function openProviderLink(providerId: string, linkIndex: number) {
    void openProviderLinkCommand(providerId, linkIndex).catch(() => {});
  }

  function requestCustomizationReset() {
    setOverlay({ kind: 'provider-reset' });
  }

  async function confirmCustomizationReset() {
    const current = settingsState();
    if (!current || resettingCustomization()) return;
    setResettingCustomization(true);
    const previous = cloneSettings(current.settings);
    try {
      await settingsController.runMutation((expectedSettingsRevision, expectedAccountRevision) =>
        resetCustomizationCommand(expectedSettingsRevision, expectedAccountRevision),
      );
      setCustomizationHistory((prev) => [...prev.slice(-19), previous]);
    } catch {
      setSettingsError('Customization could not be reset.');
    } finally {
      setResettingCustomization(false);
      setOverlay(null);
    }
  }

  async function resetProviderCustomization(providerId: string) {
    const current = settingsState();
    if (!current || resettingProviderId()) return;
    const provider = current.settings.providers.find((item) => item.id === providerId);
    if (!provider) return;
    const previous = cloneSettings(current.settings);
    setResettingProviderId(providerId);
    try {
      await settingsController.runMutation((expectedSettingsRevision, expectedAccountRevision) =>
        resetProviderCustomizationCommand(
          providerId,
          expectedSettingsRevision,
          expectedAccountRevision,
        ),
      );
      setCustomizationHistory((prev) => [...prev.slice(-19), previous]);
    } catch {
      setSettingsError(`${providerDisplayName(providerId)} customization could not be reset.`);
    } finally {
      setResettingProviderId(null);
    }
  }

  async function confirmAllSettingsReset() {
    if (!settingsState() || resettingAllSettings()) return;
    setResettingAllSettings(true);
    try {
      await windowController.sizing.settled;
      await settingsController.runMutation((expectedSettingsRevision, expectedAccountRevision) =>
        resetAllSettingsCommand(expectedSettingsRevision, expectedAccountRevision),
      );
      setCustomizationHistory([]);
      windowController.sizing.updateMode();
      windowController.sizing.updateEdge();
      setSettingsError(null);
      share.show('All settings restored');
    } catch {
      setSettingsError('Settings could not be reset.');
      windowController.sizing.updateMode();
    } finally {
      setResettingAllSettings(false);
      setOverlay(null);
    }
  }

  async function copyCanvas(canvas: HTMLCanvasElement, fallback: string) {
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error('PNG unavailable'))),
        'image/png',
      ),
    );
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    } else {
      await navigator.clipboard.writeText(fallback);
    }
    share.show('Copied to clipboard');
  }

  async function shareProvider(providerId: string) {
    const current = settingsState();
    if (!current) return;
    const card = document.querySelector<HTMLElement>(`[data-provider-id="${providerId}"]`);
    if (!card) return;
    const provider = viewState().providers[providerId]?.snapshot;
    const layout = current.settings.providers.find((item) => item.id === providerId);
    if (!provider || !layout) return;
    const snapshot = [providerDisplayName(providerId), card.innerText.trim()].join('\n');
    try {
      const rows = buildProviderShareRows(catalog(), provider, layout, current.settings, now());
      const canvas = renderProviderShareCard(catalog(), {
        providerId,
        providerNames: current.settings.providerNames,
        plan: provider.plan,
        rows,
      });
      await copyCanvas(canvas, snapshot);
    } catch {
      setSettingsError('Provider screenshot could not be copied.');
    }
  }

  async function copyLogPath() {
    const path = await getLogPath();
    await navigator.clipboard.writeText(path);
    share.show('Log path copied');
  }

  async function openLogFolder() {
    await openSystemLogFolder();
  }

  function topBarTitle() {
    const providerId = providerIdFromScreen(screen());
    if (providerId !== null) return providerDisplayName(providerId);
    return screen() === 'settings' ? 'Settings' : 'Customize';
  }

  function openAbout() {
    aboutTrigger = optionsMenuElement?.querySelector<HTMLElement>(':scope > summary') ?? null;
    setOverlay({ kind: 'about' });
    flush();
    aboutCloseButton?.focus();
  }

  function closeAbout() {
    setOverlay(null);
    flush();
    aboutTrigger?.focus();
    aboutTrigger = null;
  }

  function closeAboutFromBackdrop(event: MouseEvent) {
    if (event.target === event.currentTarget) closeAbout();
  }

  function openWebsite() {
    void openProjectWebsiteCommand().catch(() => {});
  }

  function handleAboutKeydown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAbout();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      const target =
        document.activeElement === aboutCloseButton ? aboutWebsiteButton : aboutCloseButton;
      (target ?? aboutCloseButton)?.focus();
    }
  }

  function ownsEnterKey(target: EventTarget | null) {
    if (!(target instanceof Element)) return false;
    return (
      target.closest(
        'button, a, input, select, textarea, summary, [contenteditable], [role="button"], [role="menuitem"], [role="option"], [role="combobox"]',
      ) !== null
    );
  }

  function handleOptionsKey(event: KeyboardEvent) {
    const menu = (event.currentTarget as HTMLElement).closest<HTMLDetailsElement>(
      'details.options-menu',
    );
    if (!menu) return;
    if (event.key !== 'Escape' || !menu.open) return;
    event.preventDefault();
    event.stopPropagation();
    closeOptionsMenu(true);
  }

  function closeOptionsMenu(restoreFocus = false) {
    if (shareMenuElement?.open) shareMenuElement.open = false;
    setShareMenuOpen(false);
    if (!optionsMenuElement?.open) return;
    optionsMenuElement.open = false;
    if (restoreFocus) optionsMenuElement.querySelector<HTMLElement>('summary')?.focus();
  }

  function handleWindowPointerDown(event: PointerEvent) {
    if (
      event.target instanceof Element &&
      event.target.closest('.floating-chrome__drag') !== null
    ) {
      windowController.sizing.floatingPointerDown(event);
    }
    if (
      optionsMenuElement?.open &&
      event.target instanceof Node &&
      !optionsMenuElement.contains(event.target)
    ) {
      closeOptionsMenu();
    }
  }

  async function requestNotifications() {
    if (!settingsState()) return;
    try {
      const permissionState = await requestNotificationPermission();
      settingsController.acceptExternalState(permissionState);
    } catch {
      setSettingsError('Notification permission could not be requested.');
    }
  }

  async function openNotificationSettings() {
    try {
      await openSystemNotificationSettings();
    } catch {
      setSettingsError('Notification settings could not be opened on this system.');
    }
  }

  async function checkForUpdates(manual = false) {
    if (!settingsState()) return;
    const status = await updates.check(
      manual,
      (checkedAt) => {
        const current = settingsState();
        if (!current) return;
        void saveSettings(
          { ...current.settings, lastUpdateCheckAt: checkedAt },
          { preserveError: true },
        );
      },
      (message: string) => share.show(message),
    );
    const current = settingsState();
    // A manual check overrides a dismissal: bring the banner back and, when the
    // platform updater can, run the install the dismissal had been holding off.
    // A skipped or failed check returns no status, so stale results never fire it.
    if (
      !manual ||
      !current ||
      !status?.available ||
      !status.version ||
      status.version !== current.settings.dismissedUpdateVersion
    )
      return;
    await saveSettings({ ...current.settings, dismissedUpdateVersion: null });
    if (status.installable && settingsState()?.settings.dismissedUpdateVersion === null) {
      if (screen() !== 'dashboard') navigate('dashboard');
      void updates.install();
    }
  }

  onSettled(() => {
    getVersion()
      .then((version) => setAppVersion(version))
      .catch(() => {});
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotionPreference = () => {
      setSystemReducedMotion(motionQuery.matches);
      scheduleWindowFit();
    };
    updateMotionPreference();
    motionQuery.addEventListener('change', updateMotionPreference);
    const refreshWindowState = () => {
      void settingsController.refreshIfIdle();
      windowController.sizing.updateEdge();
      windowController.sizing.updateMode();
      // Opening the panel must land on its final height at once; a spring resize here reads as a
      // rogue animation on every tray click.
      windowController.scheduleFit(true);
    };
    windowController.sizing.updateEdge();
    windowController.sizing.updateMode();
    window.addEventListener('focus', refreshWindowState);
    window.addEventListener('pointerdown', handleWindowPointerDown);

    const popover = document.querySelector<HTMLElement>('.popover');
    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleWindowFit);
    const observePanelParts = () => {
      resizeObserver?.disconnect();
      document
        .querySelectorAll<HTMLElement>(
          '.floating-chrome, .screen-page, .screen-header, .footer, .notice',
        )
        .forEach((element) => resizeObserver?.observe(element));
      scheduleWindowFit();
    };
    const mutationObserver = new MutationObserver(observePanelParts);
    if (popover) {
      mutationObserver.observe(popover, { childList: true, subtree: true, characterData: true });
    }
    observePanelParts();

    const handleKeydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (overlay() !== null) {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (showAbout()) closeAbout();
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        back();
      } else if (event.key === 'Enter' && screen() === 'dashboard' && !ownsEnterKey(event.target)) {
        event.preventDefault();
        navigate('customize');
      } else if ((event.ctrlKey || event.metaKey) && event.key === ',') {
        event.preventDefault();
        navigate(screen() === 'settings' ? 'dashboard' : 'settings');
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r') {
        event.preventDefault();
        void refresh();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'z' &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement)
      ) {
        event.preventDefault();
        undoCustomization();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'q' &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement)
      ) {
        event.preventDefault();
        quitApp();
      }
    };
    document.addEventListener('keydown', handleKeydown);
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    const listeners = createListenerRegistry(() => {
      setSettingsError((prev) => prev ?? 'QuotaGauge event bridge is unavailable.');
    });
    // A usage-state event that arrives while bootstrap is in flight is newer
    // than the snapshot bootstrap resolves with; applying the snapshot over it
    // would rewind the panel.
    let bootstrapInFlight = true;
    const markBootstrapSettled = () => {
      bootstrapInFlight = false;
    };
    listeners.add(
      onUsageState((state) => {
        if (bootstrapInFlight) markBootstrapSettled();
        setViewState(state);
      }),
    );
    listeners.add(
      onSettingsState((state) => {
        settingsController.acceptExternalState(state);
      }),
    );
    listeners.add(
      onOpenScreen((target) => navigate(target === 'settings' ? 'settings' : 'customize')),
    );
    listeners.add(
      onMainWindowHidden(() => {
        resetTransientUi();
        navigate('dashboard');
      }),
    );
    listeners.add(
      onUpdateProgress((progress) => {
        updates.setProgress(progress);
      }),
    );
    void getBootstrapState()
      .then((state) => {
        setCatalog(new ProviderCatalogIndex(state.catalog));
        if (bootstrapInFlight) {
          setViewState(state.usage);
        }
        settingsController.setState(state.settings);
        setAutomaticUpdatesReady(true);
      })
      .catch(() => setSettingsError('QuotaGauge backend is unavailable.'))
      .finally(markBootstrapSettled);

    return () => {
      document.removeEventListener('keydown', handleKeydown);
      window.clearInterval(clock);
      windowController.dispose();
      motionQuery.removeEventListener('change', updateMotionPreference);
      window.removeEventListener('focus', refreshWindowState);
      window.removeEventListener('pointerdown', handleWindowPointerDown);
      document.documentElement.removeAttribute('data-reduced-motion');
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      listeners.dispose();
      share.dispose();
    };
  });

  return (
    <main
      class={[
        'popover',
        {
          'popover--floating': floatingWindow(),
          'popover--macos': floatingWindow() && platform === 'macos',
        },
      ]}
      aria-label="QuotaGauge usage dashboard"
      onContextMenu={(event) => event.preventDefault()}
    >
      <p id="reorder-instructions" class="sr-only">
        Drag to reorder. With a keyboard, use Alt plus Up Arrow or Alt plus Down Arrow.
      </p>
      <Show when={windowController.sizing.resizeEdge === 'top'}>
        <div
          class="panel-resize-dragger panel-resize-dragger--top"
          role="separator"
          aria-label="Resize panel height"
          aria-orientation="horizontal"
          onPointerDown={windowController.sizing.resizePointerDown}
        ></div>
      </Show>
      <Show when={floatingWindow()}>
        <header class="floating-chrome" aria-label="QuotaGauge window controls">
          <div class="floating-chrome__drag">
            <QuotaGaugeMark size={14} />
            <span>QuotaGauge</span>
          </div>
          <button
            class="floating-chrome__close"
            type="button"
            aria-label="Close QuotaGauge"
            onClick={closeMainWindow}
          >
            <Icon name="close" size={12} strokeWidth={2.1} />
          </button>
        </header>
      </Show>
      <Show
        when={settingsState()}
        fallback={
          <div class="content">
            <Show when={settingsError()} fallback={<p class="empty-row">Loading QuotaGauge…</p>}>
              {(err) => (
                <div class="notice notice--blocking" role="alert">
                  {err()}
                </div>
              )}
            </Show>
          </div>
        }
      >
        {(currentSettings) => (
          <>
            <Show when={screen() !== 'dashboard'}>
              <header class="screen-header app-top-bar">
                <button
                  ref={(el) => (backButton = el)}
                  type="button"
                  onClick={back}
                  aria-label="Back"
                  data-tooltip="Back"
                >
                  <Icon name="back" size={16} strokeWidth={2.2} />
                </button>
                <h1>{topBarTitle()}</h1>
                <Show
                  when={screen() === 'customize'}
                  fallback={
                    <Show when={isProviderScreen(screen())} fallback={<span></span>}>
                      <button
                        class="text-button"
                        type="button"
                        disabled={resettingProviderId() !== null}
                        onClick={() =>
                          void resetProviderCustomization(providerIdFromScreen(screen())!)
                        }
                        aria-label={`Reset ${topBarTitle()}`}
                        data-tooltip={`Reset ${topBarTitle()}`}
                      >
                        <Icon name="reset" size={15} strokeWidth={2} />
                      </button>
                    </Show>
                  }
                >
                  <button
                    class="text-button"
                    type="button"
                    onClick={requestCustomizationReset}
                    aria-label="Reset all customization"
                    data-tooltip="Reset All Customization"
                  >
                    <Icon name="reset" size={15} strokeWidth={2} />
                  </button>
                </Show>
              </header>
            </Show>
            <div class={['content', { 'content--chrome': screen() !== 'dashboard' }]}>
              <Show when={settingsError()}>
                {(err) => (
                  <div class="notice notice--blocking" role="alert">
                    {err()}
                  </div>
                )}
              </Show>
              <div class="screen-stage">
                <div class="screen-page" data-screen={screen()} ref={(el) => (pageElement = el)}>
                  <Switch>
                    <Match when={screen() === 'dashboard'}>
                      <Dashboard
                        viewState={viewState()}
                        catalog={catalog()}
                        renamableProviderIds={currentSettings().renamableProviderIds}
                        settings={currentSettings().settings}
                        now={now()}
                        onSettingsChange={saveSettings}
                        onCustomizationChange={saveCustomization}
                        onReorderStart={beginCustomizationGesture}
                        onReorderEnd={endCustomizationGesture}
                        onCustomize={() => navigate('customize')}
                        onOpenProviderCustomize={(id) => openProviderCustomization(id, true)}
                        onRenameProvider={openRenameProvider}
                        onShare={shareProvider}
                        onRefresh={refreshProvider}
                        onOpenProviderLink={openProviderLink}
                        onContentMorph={beginContentMorph}
                        reducedMotion={reducedMotion()}
                        updates={updates}
                      />
                    </Match>
                    <Match when={screen() === 'settings'}>
                      <SettingsScreen
                        settingsView={currentSettings()}
                        platform={platform}
                        panelHeightMode={windowController.sizing.mode}
                        onChange={saveSettings}
                        onPanelHeightModeChange={(mode) =>
                          void windowController.sizing.changeMode(mode)
                        }
                        onRequestNotifications={requestNotifications}
                        onOpenNotificationSettings={openNotificationSettings}
                        updateError={updates.error}
                        checkingUpdate={updates.checking}
                        onCheckForUpdates={() => void checkForUpdates(true)}
                        onCustomize={() => navigate('customize')}
                        onCopyLogPath={copyLogPath}
                        onOpenLogFolder={openLogFolder}
                        onResetAllSettings={() => setOverlay({ kind: 'settings-reset' })}
                      />
                    </Match>
                    <Match when={screen() === 'customize'}>
                      <CustomizeProviderList
                        settings={currentSettings().settings}
                        catalog={catalog()}
                        onOpen={(id) => openProviderCustomization(id)}
                        onChange={saveCustomization}
                        onReorderStart={beginCustomizationGesture}
                        onReorderEnd={endCustomizationGesture}
                        onSettings={() => navigate('settings')}
                        reducedMotion={reducedMotion()}
                      />
                    </Match>
                    <Match when={isProviderScreen(screen())}>
                      <CustomizeProviderDetail
                        settings={currentSettings().settings}
                        providerId={providerIdFromScreen(screen())!}
                        catalog={catalog()}
                        renamableProviderIds={currentSettings().renamableProviderIds}
                        onChange={saveCustomization}
                        onNameChange={saveSettings}
                        onReorderStart={beginCustomizationGesture}
                        onReorderEnd={endCustomizationGesture}
                        reducedMotion={reducedMotion()}
                      />
                    </Match>
                  </Switch>
                </div>
              </div>
            </div>

            <Show when={screen() === 'dashboard' || screen() === 'settings'}>
              <footer class="footer">
                <button
                  class="identity"
                  type="button"
                  onClick={() => void refresh()}
                  disabled={anyRefreshing()}
                  aria-label="Refresh all provider usage"
                >
                  <span>QuotaGauge {appVersion()}</span>
                  <small>
                    {anyRefreshing()
                      ? 'Updating…'
                      : nextUpdateLabel(
                          lastFullRefresh(),
                          now(),
                          currentSettings().settings.refreshIntervalMinutes,
                        )}
                  </small>
                </button>
                <Show when={screen() === 'dashboard'}>
                  <div class="footer-actions">
                    <details class="options-menu" ref={(el) => (optionsMenuElement = el)}>
                      <summary aria-label="Open options" onKeyDown={handleOptionsKey}>
                        <span>Options</span>
                        <Icon name="chevron-down" size={11} strokeWidth={2.2} />
                      </summary>
                      <div
                        class="options-menu__panel"
                        role="menu"
                        aria-label="Options menu"
                        tabindex={-1}
                        onKeyDown={handleOptionsKey}
                        onClick={(event) => {
                          if (event.target instanceof Element && event.target.closest('button')) {
                            closeOptionsMenu();
                          }
                        }}
                      >
                        <button
                          class="menu-item"
                          type="button"
                          aria-label="Customize"
                          onClick={() => navigate('customize')}
                        >
                          <Icon name="sliders" />
                          <span>Customize</span>
                          <kbd>↩</kbd>
                        </button>
                        <button
                          class="menu-item"
                          type="button"
                          aria-label="Settings"
                          onClick={() => navigate('settings')}
                        >
                          <Icon name="gear" />
                          <span>Settings</span>
                          <kbd>{shortcuts.settings}</kbd>
                        </button>
                        <hr />
                        <details
                          ref={(el) => (shareMenuElement = el)}
                          class="share-menu"
                          onToggle={(event) => setShareMenuOpen(event.currentTarget.open)}
                        >
                          <summary>
                            <span class="share-menu__direction">
                              <Icon name="chevron-left" size={12} />
                            </span>
                            <span>Share Screenshot</span>
                          </summary>
                          <div>
                            <Show when={shareMenuOpen()}>
                              <For
                                each={currentSettings().settings.providers.filter(
                                  (provider) => provider.enabled && catalog().provider(provider.id),
                                )}
                              >
                                {(provider) => (
                                  <button
                                    type="button"
                                    onClick={() => void shareProvider(provider.id)}
                                  >
                                    {providerDisplayName(provider.id)}
                                  </button>
                                )}
                              </For>
                            </Show>
                          </div>
                        </details>
                        <button
                          class="menu-item"
                          type="button"
                          onClick={() => void checkForUpdates(true)}
                        >
                          <Icon name="refresh" />
                          <span>Check for Updates…</span>
                        </button>
                        <hr />
                        <button class="menu-item" type="button" onClick={openAbout}>
                          <Icon name="about" />
                          <span>About QuotaGauge</span>
                        </button>
                        <button
                          class="menu-item menu-item--danger"
                          type="button"
                          aria-label="Quit QuotaGauge"
                          onClick={quitApp}
                        >
                          <Icon name="power" />
                          <span>Quit QuotaGauge</span>
                          <kbd>{shortcuts.quit}</kbd>
                        </button>
                      </div>
                    </details>
                  </div>
                </Show>
              </footer>
            </Show>

            <Show when={share.message}>
              {(msg) => (
                <div class="transient-pill" role="status">
                  <Icon name="check" size={15} strokeWidth={2.4} />
                  {msg()}
                </div>
              )}
            </Show>

            <Show when={resetConfirmationOpen()}>
              <ConfirmationSheet
                title="Reset All Customization?"
                message="This turns installed providers back on and restores every provider's metric visibility and order."
                confirmLabel="Reset All"
                pending={resettingCustomization()}
                onConfirm={() => void confirmCustomizationReset()}
                onCancel={() => setOverlay(null)}
              />
            </Show>

            <Show when={settingsResetConfirmationOpen()}>
              <ConfirmationSheet
                title="Reset All Settings?"
                message="This restores appearance, notifications, shortcuts, updates, panel sizing, provider names, and layout. Provider sign-ins, API keys, and usage history stay in place. This cannot be undone."
                confirmLabel="Reset All"
                pending={resettingAllSettings()}
                onConfirm={() => void confirmAllSettingsReset()}
                onCancel={() => setOverlay(null)}
              />
            </Show>

            <Show when={renameCard()}>
              {(card) => (
                <RenameProviderSheet
                  initialValue={card().initialValue}
                  onRename={renameProvider}
                  onCancel={closeRenameProvider}
                />
              )}
            </Show>

            <Show when={showAbout()}>
              <div
                class="about-backdrop"
                role="presentation"
                onClick={closeAboutFromBackdrop}
                onKeyDown={handleAboutKeydown}
              >
                <div
                  class="about-card"
                  role="dialog"
                  tabindex={-1}
                  aria-modal="true"
                  aria-label="About QuotaGauge"
                >
                  <button
                    ref={(el) => (aboutCloseButton = el)}
                    class="about-card__close"
                    type="button"
                    aria-label="Close About"
                    onClick={closeAbout}
                  >
                    <Icon name="close" size={11} strokeWidth={2.3} />
                  </button>
                  <QuotaGaugeMark size={44} />
                  <h1>QuotaGauge</h1>
                  <p>Version {appVersion()}</p>
                  <small>Private, local usage monitoring for your AI coding tools.</small>
                  <button
                    ref={(el) => (aboutWebsiteButton = el)}
                    class="about-card__link"
                    type="button"
                    aria-label="QuotaGauge website, opens in browser"
                    onClick={openWebsite}
                  >
                    <span>actitud.xyz/projects/quotagauge</span>
                    <Icon name="external-link" size={10} strokeWidth={1.8} />
                  </button>
                </div>
              </div>
            </Show>
          </>
        )}
      </Show>
      <Show when={windowController.sizing.resizeEdge === 'bottom'}>
        <div
          class="panel-resize-dragger panel-resize-dragger--bottom"
          role="separator"
          aria-label="Resize panel height"
          aria-orientation="horizontal"
          onPointerDown={windowController.sizing.resizePointerDown}
        ></div>
      </Show>
    </main>
  );
}
