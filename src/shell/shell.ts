import type { Editor, Picture, Tool } from '../core/types';
import { downloadName, exportPicture } from '../export/export';
import { attachDropAndPaste, openFile, openFileAnyway, type OpenError } from '../open/open';
import { groupTools, redoHint, undoHint } from './hints';
import { createIcon } from './icon';
import { isEditableTarget, matchShortcut } from './keyboard';
import { pickLayout, startScreen, type ShellLayout } from './layout';
import {
  applySettings,
  loadSettings,
  saveSettings,
  SIZE_OPTIONS,
  THEME_OPTIONS,
  type InterfaceSize,
  type ShellSettings,
  type StorageLike,
  type ThemePreference,
} from './settings';
import { DEFAULT_STAGE_MARGIN, fit } from './viewport';

export interface ShellOptions {
  editor: Editor;
  tools: readonly Tool[];
  /** Optional download override; part p15 replaces the default PNG save with its dialog. */
  onDownload?: (picture: Picture) => void | Promise<void>;
  storage?: StorageLike | null;
}

export interface ShellHandle {
  /** Selects a tool by id, or closes the active tool when id is null. */
  selectTool(id: string | null): void;
  /** Re-fits and redraws the picture canvas. */
  redraw(): void;
  /** Cleans up all listeners, observers, and active tool state. */
  destroy(): void;
}

const COMPACT_STAGE_MARGIN = 12;

export function hasWaitingToolAction(panelBody: HTMLElement): boolean {
  const candidates = panelBody.querySelectorAll<HTMLButtonElement>(
    'button.button-main, button[data-primary]:not([data-primary="false"])',
  );
  for (const button of candidates) {
    // :disabled includes buttons disabled by their fieldset.
    if (button.matches(':disabled') || button.closest('[hidden]')) continue;
    const visible = button.checkVisibility
      ? button.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })
      : button.getClientRects().length > 0;
    if (visible) return true;
  }
  return false;
}

function errorMessageOf(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

async function savePictureAsPng(picture: Picture): Promise<void> {
  const blob = await exportPicture(picture.bitmap, { format: 'png' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = downloadName(picture.name, 'png');
  document.body.append(link);
  link.click();
  link.remove();
  // Keep the blob URL alive briefly so the browser finishes starting the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Mounts the hubnx Photo shell into container and wires it to the editor and tool list. */
export function mountShell(container: HTMLElement, options: ShellOptions): ShellHandle {
  const { editor, tools, storage } = options;

  let settings: ShellSettings = loadSettings(storage);
  applySettings(settings, document.documentElement);

  let currentLayout: ShellLayout = pickLayout(window.innerWidth, window.innerHeight);
  let activeTool: Tool | null = null;
  let activeCleanup: (() => void) | null = null;
  let isExporting = false;
  let isMenuOpen = false;
  let dragDepth = 0;

  // Root shell container
  const root = document.createElement('div');
  root.className = 'shell';
  root.dataset.layout = currentLayout;

  // Hidden file input shared by Open a picture and Ctrl/Cmd+O
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*,.psd';
  fileInput.hidden = true;
  fileInput.setAttribute('aria-label', 'Open a picture');

  // --- Top bar ---
  const topbar = document.createElement('header');
  topbar.className = 'shell-topbar';

  const brand = document.createElement('div');
  brand.className = 'shell-brand';

  const appIcon = document.createElement('span');
  appIcon.className = 'shell-app-icon';
  appIcon.setAttribute('aria-hidden', 'true');
  appIcon.append(createIcon('image', { size: 16 }));

  const appName = document.createElement('span');
  appName.className = 'shell-app-name';
  appName.textContent = 'hubnx Photo';

  const fileName = document.createElement('span');
  fileName.className = 'shell-file-name';
  fileName.hidden = true;

  brand.append(appIcon, appName, fileName);

  const historyGroup = document.createElement('div');
  historyGroup.className = 'shell-history';
  historyGroup.setAttribute('role', 'group');
  historyGroup.setAttribute('aria-label', 'History');

  const undoButton = document.createElement('button');
  undoButton.type = 'button';
  undoButton.className = 'button button-icon';
  undoButton.append(createIcon('undo-2', { size: 20 }));

  const redoButton = document.createElement('button');
  redoButton.type = 'button';
  redoButton.className = 'button button-icon';
  redoButton.append(createIcon('redo-2', { size: 20 }));

  historyGroup.append(undoButton, redoButton);

  const actions = document.createElement('div');
  actions.className = 'shell-actions';

  // Settings menu
  const settingsWrap = document.createElement('div');
  settingsWrap.className = 'shell-settings';

  const settingsButton = document.createElement('button');
  settingsButton.type = 'button';
  settingsButton.className = 'button button-icon';
  settingsButton.setAttribute('aria-label', 'Settings');
  settingsButton.title = 'Settings';
  settingsButton.setAttribute('aria-haspopup', 'menu');
  settingsButton.setAttribute('aria-expanded', 'false');
  settingsButton.setAttribute('aria-controls', 'shell-settings-menu');
  settingsButton.append(createIcon('settings', { size: 20 }));

  const settingsMenu = document.createElement('div');
  settingsMenu.id = 'shell-settings-menu';
  settingsMenu.className = 'shell-menu';
  settingsMenu.setAttribute('role', 'menu');
  settingsMenu.setAttribute('aria-label', 'Settings');
  settingsMenu.hidden = true;

  const menuItemButtons: HTMLButtonElement[] = [];
  const themeButtons = new Map<ThemePreference, HTMLButtonElement>();
  const sizeButtons = new Map<InterfaceSize, HTMLButtonElement>();

  function buildMenuGroup<T extends string>(
    headingId: string,
    headingText: string,
    items: ReadonlyArray<{ value: T; label: string }>,
    registry: Map<T, HTMLButtonElement>,
    onPick: (value: T) => void,
  ): HTMLDivElement {
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-labelledby', headingId);

    const heading = document.createElement('div');
    heading.id = headingId;
    heading.className = 'shell-menu-heading';
    heading.textContent = headingText;
    group.append(heading);

    for (const item of items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'shell-menu-item';
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', 'false');

      const check = document.createElement('span');
      check.className = 'shell-menu-check';
      check.setAttribute('aria-hidden', 'true');
      check.append(createIcon('check', { size: 16 }));

      const label = document.createElement('span');
      label.textContent = item.label;

      button.append(check, label);
      button.addEventListener('click', () => onPick(item.value));
      registry.set(item.value, button);
      menuItemButtons.push(button);
      group.append(button);
    }

    return group;
  }

  function updateSettings(next: ShellSettings): void {
    settings = next;
    applySettings(settings, document.documentElement);
    saveSettings(settings, storage);
    syncSettingsMenu();
    redraw();
  }

  const themeGroup = buildMenuGroup(
    'shell-theme-heading',
    'Theme',
    THEME_OPTIONS,
    themeButtons,
    (theme) => updateSettings({ ...settings, theme }),
  );
  const menuSeparator = document.createElement('hr');
  menuSeparator.className = 'shell-menu-separator';
  menuSeparator.setAttribute('role', 'separator');
  const sizeGroup = buildMenuGroup(
    'shell-size-heading',
    'Interface size',
    SIZE_OPTIONS,
    sizeButtons,
    (size) => updateSettings({ ...settings, size }),
  );

  settingsMenu.append(themeGroup, menuSeparator, sizeGroup);
  settingsWrap.append(settingsButton, settingsMenu);

  // Download button
  const downloadButton = document.createElement('button');
  downloadButton.type = 'button';
  downloadButton.className = 'button button-secondary shell-download';
  downloadButton.append(createIcon('download', { size: 16 }));
  const downloadLabel = document.createElement('span');
  downloadLabel.textContent = 'Download';
  downloadButton.append(downloadLabel);

  actions.append(settingsWrap, downloadButton);
  topbar.append(brand, historyGroup, actions);

  // --- Workspace ---
  const workspace = document.createElement('div');
  workspace.className = 'shell-workspace';

  // Tool rail
  const rail = document.createElement('nav');
  rail.className = 'shell-rail';
  rail.setAttribute('aria-label', 'Tools');

  const toolButtons = new Map<string, HTMLButtonElement>();
  const toolById = new Map<string, Tool>();
  const orderedGroups = groupTools(tools);
  if (orderedGroups.length === 0) {
    rail.hidden = true;
  } else {
    for (const group of orderedGroups) {
      const groupEl = document.createElement('div');
      groupEl.className = 'shell-rail-group';
      groupEl.setAttribute('role', 'group');
      groupEl.setAttribute('aria-label', group.label);

      for (const tool of group.tools) {
        toolById.set(tool.id, tool);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'shell-tool';
        button.dataset.toolId = tool.id;
        button.title = tool.name;
        button.setAttribute('aria-pressed', 'false');

        button.append(createIcon(tool.icon, { size: 20, className: 'shell-tool-icon' }));
        const nameEl = document.createElement('span');
        nameEl.className = 'shell-tool-name';
        nameEl.textContent = tool.name;
        button.append(nameEl);

        button.addEventListener('click', () => {
          selectTool(activeTool?.id === tool.id ? null : tool.id);
        });

        toolButtons.set(tool.id, button);
        groupEl.append(button);
      }

      rail.append(groupEl);
    }
  }

  // Settings panel
  const panel = document.createElement('aside');
  panel.className = 'shell-panel';
  panel.setAttribute('aria-label', 'Tool settings');
  panel.hidden = true;

  const panelHead = document.createElement('div');
  panelHead.className = 'shell-panel-head';

  const panelTitle = document.createElement('h2');
  panelTitle.className = 'shell-panel-title';

  const panelClose = document.createElement('button');
  panelClose.type = 'button';
  panelClose.className = 'button button-icon shell-panel-close';
  panelClose.setAttribute('aria-label', 'Close tool settings');
  panelClose.title = 'Close tool settings';
  panelClose.append(createIcon('x', { size: 16 }));

  panelHead.append(panelTitle, panelClose);

  const panelBody = document.createElement('div');
  panelBody.className = 'shell-panel-body';

  panel.append(panelHead, panelBody);

  // Stage
  const stage = document.createElement('main');
  stage.className = 'shell-stage';

  // Start card (§8)
  const startCard = document.createElement('section');
  startCard.className = 'shell-start';
  startCard.setAttribute('aria-labelledby', 'shell-start-title');

  const startIcon = document.createElement('span');
  startIcon.className = 'shell-start-icon';
  startIcon.setAttribute('aria-hidden', 'true');
  startIcon.append(createIcon('image', { size: 24 }));

  const startTitle = document.createElement('h1');
  startTitle.id = 'shell-start-title';
  startTitle.className = 'shell-start-title';

  const openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.className = 'button button-main shell-open-button';
  openButton.append(createIcon('plus', { size: 16 }), 'Open a picture');

  const startHint = document.createElement('p');
  startHint.className = 'shell-start-hint';
  startHint.textContent = 'or paste one';

  const startPrivacy = document.createElement('p');
  startPrivacy.className = 'shell-start-privacy';
  startPrivacy.textContent = 'Your picture stays on this computer.';

  const startError = document.createElement('p');
  startError.className = 'shell-start-error';
  startError.setAttribute('role', 'alert');
  startError.hidden = true;

  startCard.append(startIcon, startTitle, openButton, startHint, startPrivacy, startError);

  // Picture viewport
  const viewport = document.createElement('div');
  viewport.className = 'shell-viewport';
  viewport.hidden = true;

  const canvas = document.createElement('canvas');
  canvas.className = 'shell-canvas';
  canvas.setAttribute('role', 'img');
  viewport.append(canvas);

  // Error banner for errors while a picture is already open
  const errorBanner = document.createElement('div');
  errorBanner.className = 'shell-error';
  errorBanner.setAttribute('role', 'alert');
  errorBanner.hidden = true;

  const errorBannerIcon = createIcon('circle-alert', { size: 16 });
  const errorBannerText = document.createElement('span');
  const errorBannerDismiss = document.createElement('button');
  errorBannerDismiss.type = 'button';
  errorBannerDismiss.className = 'button button-icon shell-error-dismiss';
  errorBannerDismiss.setAttribute('aria-label', 'Dismiss message');
  errorBannerDismiss.title = 'Dismiss message';
  errorBannerDismiss.append(createIcon('x', { size: 16 }));
  errorBanner.append(errorBannerIcon, errorBannerText, errorBannerDismiss);

  // Busy live region
  const busyLine = document.createElement('div');
  busyLine.className = 'shell-busy';
  busyLine.setAttribute('role', 'status');
  busyLine.setAttribute('aria-live', 'polite');
  busyLine.dataset.busy = 'false';

  stage.append(startCard, errorBanner, viewport, busyLine);
  workspace.append(rail, panel, stage);
  root.append(topbar, workspace, fileInput);
  container.replaceChildren(root);

  // --- State helpers ---
  const finePointer = window.matchMedia('(pointer: fine)');
  function syncStartScreen(): void {
    const { floating, title } = startScreen({ width: window.innerWidth, finePointer: finePointer.matches });
    startTitle.textContent = title;
    startHint.hidden = floating;
    if (floating && openButton.parentElement !== stage) startCard.after(openButton);
    if (!floating && openButton.parentElement !== startCard) startHint.before(openButton);
  }

  function syncSettingsMenu(): void {
    for (const [value, button] of themeButtons) {
      button.setAttribute('aria-checked', String(settings.theme === value));
    }
    for (const [value, button] of sizeButtons) {
      button.setAttribute('aria-checked', String(settings.size === value));
    }
  }

  function setMenuOpen(open: boolean, moveFocus = false): void {
    isMenuOpen = open;
    settingsMenu.hidden = !open;
    settingsButton.setAttribute('aria-expanded', String(open));
    if (open && moveFocus) {
      menuItemButtons[0]?.focus();
    }
  }

  function clearError(): void {
    startError.hidden = true;
    startError.replaceChildren();
    errorBanner.hidden = true;
    errorBannerText.textContent = '';
  }

  function showError(message: string): HTMLElement {
    if (editor.picture()) {
      errorBannerText.textContent = message;
      errorBanner.hidden = false;
      return errorBannerText;
    } else {
      const text = document.createElement('span');
      text.textContent = message;
      startError.replaceChildren(createIcon('circle-alert', { size: 16 }), text);
      startError.hidden = false;
      return text;
    }
  }

  function updateDownloadButton(): void {
    const hasPicture = editor.picture() !== null;
    const toolWaiting = activeTool !== null && hasWaitingToolAction(panelBody);
    const isMain = hasPicture && !toolWaiting;

    downloadButton.disabled = !hasPicture || isExporting;
    downloadButton.classList.toggle('button-main', isMain);
    downloadButton.classList.toggle('button-secondary', !isMain);
  }

  function redraw(): void {
    const picture = editor.picture();
    if (!picture) return;

    const stageWidth = viewport.clientWidth;
    const stageHeight = viewport.clientHeight;
    if (stageWidth <= 0 || stageHeight <= 0) return;

    const margin =
      currentLayout === 'wide' || currentLayout === 'medium'
        ? DEFAULT_STAGE_MARGIN
        : COMPACT_STAGE_MARGIN;
    const rect = fit(picture.bitmap.width, picture.bitmap.height, stageWidth, stageHeight, margin);
    const dpr = Math.max(1, window.devicePixelRatio || 1);

    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    canvas.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    canvas.setAttribute(
      'aria-label',
      `${picture.name}, ${picture.bitmap.width} by ${picture.bitmap.height} pixels`,
    );

    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture.bitmap, 0, 0, canvas.width, canvas.height);
  }

  function syncEditorState(): void {
    const picture = editor.picture();
    openButton.hidden = picture !== null;
    const busy = editor.busy();
    busyLine.textContent = busy ?? '';
    busyLine.dataset.busy = busy ? 'true' : 'false';

    if (picture) {
      clearError();
      fileName.textContent = picture.name;
      fileName.hidden = false;
      startCard.hidden = true;
      viewport.hidden = false;
      redraw();
    } else {
      fileName.textContent = '';
      fileName.hidden = true;
      viewport.hidden = true;
      startCard.hidden = false;
    }

    const undoStep = editor.undoName();
    const undoText = undoHint(undoStep);
    undoButton.disabled = undoStep === null;
    undoButton.title = undoText;
    undoButton.setAttribute('aria-label', undoText);

    const redoStep = editor.redoName();
    const redoText = redoHint(redoStep);
    redoButton.disabled = redoStep === null;
    redoButton.title = redoText;
    redoButton.setAttribute('aria-label', redoText);

    updateDownloadButton();
  }

  function closeActiveTool(): void {
    if (activeCleanup) {
      try {
        activeCleanup();
      } catch (error) {
        console.error('shell.tool_close_failed', { id: activeTool?.id, error });
      }
      activeCleanup = null;
    }
    if (activeTool) {
      const prevButton = toolButtons.get(activeTool.id);
      prevButton?.classList.remove('is-active');
      prevButton?.setAttribute('aria-pressed', 'false');
      activeTool = null;
    }
    panelBody.replaceChildren();
    panel.hidden = true;
    updateDownloadButton();
  }

  function selectTool(id: string | null): void {
    if (id === null) {
      closeActiveTool();
      redraw();
      return;
    }

    const nextTool = toolById.get(id);
    if (!nextTool) return;
    if (activeTool?.id === nextTool.id) return;

    closeActiveTool();
    activeTool = nextTool;

    const button = toolButtons.get(nextTool.id);
    button?.classList.add('is-active');
    button?.setAttribute('aria-pressed', 'true');

    panelTitle.textContent = nextTool.name;
    panel.setAttribute('aria-label', nextTool.name);
    panel.hidden = false;

    try {
      activeCleanup = nextTool.open(panelBody, editor);
    } catch (error) {
      console.error('shell.tool_open_failed', { id: nextTool.id, error });
      const failNote = document.createElement('p');
      failNote.textContent = errorMessageOf(error, 'This tool could not be opened.');
      panelBody.replaceChildren(failNote);
    }

    updateDownloadButton();
    redraw();
  }

  function triggerOpenDialog(): void {
    fileInput.click();
  }

  async function triggerDownload(): Promise<void> {
    const picture = editor.picture();
    if (!picture || isExporting) return;

    isExporting = true;
    updateDownloadButton();
    try {
      if (options.onDownload) {
        await options.onDownload(picture);
      } else {
        await savePictureAsPng(picture);
      }
    } catch (error) {
      console.error('shell.download_failed', error);
      showError(errorMessageOf(error, 'Could not download this picture. Try again.'));
    } finally {
      isExporting = false;
      updateDownloadButton();
    }
  }

  // --- Event wiring ---
  const onUndoClick = () => editor.undo();
  const onRedoClick = () => editor.redo();
  const onOpenClick = () => triggerOpenDialog();
  const onDownloadClick = () => {
    void triggerDownload();
  };
  const onPanelCloseClick = () => {
    const prevId = activeTool?.id;
    selectTool(null);
    if (prevId) toolButtons.get(prevId)?.focus();
  };
  const onErrorDismissClick = () => clearError();

  function showOpenError(error: OpenError, file: File) {
    const line = showError(error.message);
    if (error.code !== 'too-large') return;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'button button-secondary';
    retry.textContent = 'Open anyway';
    retry.addEventListener('click', () => openPicture(file, openFileAnyway));
    line.append(' ', retry);
  }

  const onFileChange = () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) void openPicture(file);
  };

  async function openPicture(file: File, open = openFile) {
    clearError();
    try {
      await open(file, editor);
    } catch (error) {
      console.error('shell.open_failed', error);
      showOpenError(error as OpenError, file);
    }
  }

  const onSettingsButtonClick = () => {
    setMenuOpen(!isMenuOpen);
  };

  const onSettingsButtonKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' && !isMenuOpen) {
      event.preventDefault();
      setMenuOpen(true, true);
    }
  };

  const onSettingsMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setMenuOpen(false);
      settingsButton.focus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const current = menuItemButtons.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex =
        current === -1
          ? 0
          : (current + step + menuItemButtons.length) % menuItemButtons.length;
      menuItemButtons[nextIndex]?.focus();
    }
  };

  const onDocumentPointerDown = (event: PointerEvent) => {
    if (isMenuOpen && !settingsWrap.contains(event.target as Node)) {
      setMenuOpen(false);
    }
  };

  const onWindowKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && isMenuOpen) {
      setMenuOpen(false);
      settingsButton.focus();
      return;
    }

    const action = matchShortcut({
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      isEditingText: isEditableTarget(event.target),
    });
    if (!action) return;

    event.preventDefault();
    if (event.repeat && (action === 'open' || action === 'download')) return;

    if (action === 'undo') {
      editor.undo();
    } else if (action === 'redo') {
      editor.redo();
    } else if (action === 'open') {
      triggerOpenDialog();
    } else if (action === 'download') {
      void triggerDownload();
    }
  };

  const onWindowResize = () => {
    const nextLayout = pickLayout(window.innerWidth, window.innerHeight);
    if (nextLayout !== currentLayout) {
      currentLayout = nextLayout;
      root.dataset.layout = currentLayout;
    }
    syncStartScreen();
    updateDownloadButton();
    redraw();
  };

  const onDragEnter = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    dragDepth++;
    root.dataset.dragging = 'true';
  };

  const onDragLeave = () => {
    if (dragDepth > 0) dragDepth--;
    if (dragDepth === 0) delete root.dataset.dragging;
  };

  const onDragFinish = () => {
    dragDepth = 0;
    delete root.dataset.dragging;
  };

  undoButton.addEventListener('click', onUndoClick);
  redoButton.addEventListener('click', onRedoClick);
  openButton.addEventListener('click', onOpenClick);
  downloadButton.addEventListener('click', onDownloadClick);
  panelClose.addEventListener('click', onPanelCloseClick);
  errorBannerDismiss.addEventListener('click', onErrorDismissClick);
  fileInput.addEventListener('change', onFileChange);
  settingsButton.addEventListener('click', onSettingsButtonClick);
  settingsButton.addEventListener('keydown', onSettingsButtonKeyDown);
  settingsMenu.addEventListener('keydown', onSettingsMenuKeyDown);
  document.addEventListener('pointerdown', onDocumentPointerDown);
  window.addEventListener('keydown', onWindowKeyDown);
  window.addEventListener('resize', onWindowResize);
  finePointer.addEventListener('change', syncStartScreen);
  document.documentElement.addEventListener('dragenter', onDragEnter);
  document.documentElement.addEventListener('dragleave', onDragLeave);
  document.documentElement.addEventListener('drop', onDragFinish);

  const stopDropAndPaste = attachDropAndPaste(document.documentElement, editor, showOpenError);
  const stopEditor = editor.onChange(syncEditorState);

  const panelObserver = new MutationObserver(() => updateDownloadButton());
  panelObserver.observe(panelBody, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['disabled', 'hidden', 'class', 'style', 'open', 'data-primary'],
  });

  const resizeObserver =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => redraw()) : null;
  resizeObserver?.observe(viewport);

  syncStartScreen();
  syncSettingsMenu();
  syncEditorState();

  return {
    selectTool,
    redraw,
    destroy() {
      closeActiveTool();
      stopEditor();
      stopDropAndPaste();
      panelObserver.disconnect();
      resizeObserver?.disconnect();
      undoButton.removeEventListener('click', onUndoClick);
      redoButton.removeEventListener('click', onRedoClick);
      openButton.removeEventListener('click', onOpenClick);
      downloadButton.removeEventListener('click', onDownloadClick);
      panelClose.removeEventListener('click', onPanelCloseClick);
      errorBannerDismiss.removeEventListener('click', onErrorDismissClick);
      fileInput.removeEventListener('change', onFileChange);
      settingsButton.removeEventListener('click', onSettingsButtonClick);
      settingsButton.removeEventListener('keydown', onSettingsButtonKeyDown);
      settingsMenu.removeEventListener('keydown', onSettingsMenuKeyDown);
      document.removeEventListener('pointerdown', onDocumentPointerDown);
      window.removeEventListener('keydown', onWindowKeyDown);
      window.removeEventListener('resize', onWindowResize);
      finePointer.removeEventListener('change', syncStartScreen);
      document.documentElement.removeEventListener('dragenter', onDragEnter);
      document.documentElement.removeEventListener('dragleave', onDragLeave);
      document.documentElement.removeEventListener('drop', onDragFinish);
      root.remove();
    },
  };
}
