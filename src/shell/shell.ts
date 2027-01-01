import { anythingOverPage } from '@hubnx/web-parts/popup';
import { count } from '../core/count';
import { phone, pictureWord } from '../core/phone';
import { saveFile } from '../core/save-file';
import { drawPicture } from '../core/draw';
import { isLost } from '../core/lost';
import type { CloseTool, Editor, EditorChange, Picture, Tool, View } from '../core/types';
import { downloadName, exportPicture } from '../export/export';
import { attachDropAndPaste, isQuestion, openFile, OpenError, type Accepted } from '../open/open';
import { groupTools, redoHint, undoHint } from './hints';
import { createIcon } from './icon';
import { isEditableTarget, isInteractiveTarget, matchShortcut } from './keyboard';
import { keyboardTook, LAYOUT_BREAKPOINTS, pickLayout, startScreen, type ShellLayout } from './layout';
import { openPageSheet } from './page-sheet';
import { watchPicture } from './lost-picture';
import { lostInStop, noteAtStake } from './stopped';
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
import {
  clampView, DEFAULT_STAGE_MARGIN, fitView, formatZoom, panView,
  pictureToScreen as mapPictureToScreen, pinchView, placePicture, screenToPicture as mapScreenToPicture,
  stepZoom, wheelPixels, wheelZoomFactor, zoomAt, type Drawn, type Pinch, type Point, type ViewState,
} from './view';

export type { Point, Size, ViewState } from './view';

export interface ShellOptions {
  editor: Editor;
  tools: readonly Tool[];
  appLink?: HTMLAnchorElement | null;
  /** Optional download override; `src/export/` replaces the default PNG save with its dialog. */
  onDownload?: (picture: Picture) => void | Promise<void>;
  storage?: StorageLike | null;
}

export interface ShellHandle {
  /** Opens a picture that comes from elsewhere, another app say, and asks first when changes would be lost. */
  openPicture(arriving: Promise<File>): Promise<void>;
  /** Selects a tool by id, or closes the active tool when id is null. */
  selectTool(id: string | null): void;
  /** Redraws the picture canvas for the current view and stage size. */
  redraw(): void;
  /** Maps a point in picture pixels to stage CSS pixels. */
  pictureToScreen(point: Point): Point;
  /** Maps a point in stage CSS pixels to picture pixels. */
  screenToPicture(point: Point): Point;
  /** Called whenever zoom or pan changes; returns a function that stops listening. */
  onViewChange(listener: (state: ViewState) => void): () => void;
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

async function copyPicture(picture: Picture): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('clipboard unavailable');
  }
  // Pass the PNG promise directly so Safari keeps the user gesture alive.
  await navigator.clipboard.write([
    new ClipboardItem({ 'image/png': exportPicture(picture.bitmap, { format: 'png' }) }),
  ]);
}

function menuSeparator(): HTMLHRElement {
  const line = document.createElement('hr');
  line.className = 'shell-menu-separator';
  line.setAttribute('role', 'separator');
  return line;
}

/** Mounts the hubnx Photo shell into container and wires it to the editor and tool list. */
export function mountShell(container: HTMLElement, options: ShellOptions): ShellHandle {
  const { editor, tools, storage, appLink } = options;

  let settings: ShellSettings = loadSettings(storage);
  applySettings(settings, document.documentElement);

  const viewAbort = new AbortController();
  const { signal } = viewAbort;
  const windowSize = () => ({ width: window.innerWidth, height: window.innerHeight });
  let laidOut = windowSize(); // the window as it is without a keyboard
  let currentLayout: ShellLayout = pickLayout(laidOut.width, laidOut.height);
  let activeTool: Tool | null = null;
  let activeCleanup: CloseTool | null = null;
  let isExporting = false;
  let dragDepth = 0;
  let view: ViewState = { scale: 1, x: 0, y: 0, fitted: true };
  // The view on whole screen pixels: what is on screen, and so what tools measure by.
  let drawn: Drawn = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
  let overlayOrigin: Point = { x: 0, y: 0 };
  let lastNotified = '';
  let spaceHeld = false;
  let panId: number | null = null;
  let lastPan: Point | null = null;
  const touches = new Map<number, Point>();
  let pinchStart: { view: ViewState; pinch: Pinch } | null = null;
  const viewListeners = new Set<(state: ViewState) => void>();

  // Root shell container
  const root = document.createElement('div');
  root.className = 'shell';
  root.dataset.layout = currentLayout;

  // Hidden file input shared by Open a picture, Open another picture and Ctrl/Cmd+O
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

  const openAnotherButton = document.createElement('button');
  openAnotherButton.type = 'button';
  openAnotherButton.className = 'button button-icon shell-open-another';
  openAnotherButton.setAttribute('aria-label', 'Open another picture');
  openAnotherButton.title = 'Open another picture';
  openAnotherButton.append(createIcon('folder-open', { size: 20 }));

  brand.append(appIcon, appName, fileName, openAnotherButton);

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

  // Zoom menu (§5, §6)
  const zoomWrap = document.createElement('div');
  zoomWrap.className = 'shell-zoom';
  const zoomButton = document.createElement('button');
  zoomButton.type = 'button';
  zoomButton.className = 'button button-secondary shell-zoom-button';
  zoomButton.title = 'Zoom';
  zoomButton.setAttribute('aria-haspopup', 'menu');
  zoomButton.setAttribute('aria-expanded', 'false');
  zoomButton.setAttribute('aria-controls', 'shell-zoom-menu');
  const zoomLabel = document.createElement('span');
  zoomLabel.textContent = '100%';
  zoomButton.append(zoomLabel, createIcon('chevron-down', { size: 16 }));

  const zoomMenu = document.createElement('div');
  zoomMenu.id = 'shell-zoom-menu';
  zoomMenu.className = 'shell-menu';
  zoomMenu.setAttribute('role', 'menu');
  zoomMenu.setAttribute('aria-label', 'Zoom');
  zoomMenu.hidden = true;

  const modKey = /Mac|iPhone|iPad/i.test(navigator.userAgent) ? '⌘ ' : 'Ctrl+';
  const zoomItemButtons: HTMLButtonElement[] = [];
  for (const entry of [
    { label: 'Zoom in', shortcut: `${modKey}+`, run: () => zoomByStep(1) },
    { label: 'Zoom out', shortcut: `${modKey}−`, run: () => zoomByStep(-1) },
    null,
    { label: 'Fit', shortcut: `${modKey}0`, run: () => resetToFit() },
    { label: '100%', shortcut: `${modKey}1`, run: () => zoomTo(1) },
  ]) {
    if (!entry) {
      const sep = document.createElement('hr');
      sep.className = 'shell-menu-separator';
      sep.setAttribute('role', 'separator');
      zoomMenu.append(sep);
      continue;
    }
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'shell-menu-item';
    item.setAttribute('role', 'menuitem');
    item.append(entry.label);
    const hint = document.createElement('span');
    hint.className = 'shell-menu-shortcut';
    hint.textContent = entry.shortcut;
    item.append(hint);
    item.addEventListener('click', () => {
      entry.run();
      zoomMenuHandle.setOpen(false);
      zoomButton.focus();
    }, { signal });
    zoomItemButtons.push(item);
    zoomMenu.append(item);
  }
  zoomWrap.append(zoomButton, zoomMenu);

  const centerGroup = document.createElement('div');
  centerGroup.className = 'shell-center';
  centerGroup.append(historyGroup, zoomWrap);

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

  const menuItems: HTMLElement[] = [];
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
      menuItems.push(button);
      group.append(button);
    }

    return group;
  }

  /** A page about the app: in a tab of its own, or over the editor in the phone app, which has none. Gone to, it would lose the picture. */
  function buildMenuLink(text: string, href: string): HTMLAnchorElement {
    const link = document.createElement('a');
    link.className = 'shell-menu-item';
    link.href = href;
    link.setAttribute('role', 'menuitem');
    // The empty check column keeps the words in line with the choices above.
    const check = document.createElement('span');
    check.className = 'shell-menu-check';
    const label = document.createElement('span');
    label.textContent = text;
    link.append(check, label);
    if (!phone) {
      link.target = '_blank';
      link.rel = 'noopener';
      link.setAttribute('aria-label', `${text} (opens in a new tab)`);
    }
    link.addEventListener('click', (event) => {
      settingsMenuHandle.setOpen(false);
      settingsButton.focus();
      if (!phone) return;
      event.preventDefault();
      openPageSheet(href, text);
    });
    link.addEventListener('keydown', (event) => {
      if (event.key !== ' ') return;
      event.preventDefault();
      link.click();
    });
    menuItems.push(link);
    return link;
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
  const sizeGroup = buildMenuGroup(
    'shell-size-heading',
    'Interface size',
    SIZE_OPTIONS,
    sizeButtons,
    (size) => updateSettings({ ...settings, size }),
  );

  settingsMenu.append(themeGroup, menuSeparator(), sizeGroup, menuSeparator(),
    buildMenuLink('About hubnx Photo', '/about/'), buildMenuLink('Privacy', '/privacy/'));
  settingsWrap.append(settingsButton, settingsMenu);

  // Download button
  const downloadButton = document.createElement('button');
  downloadButton.type = 'button';
  downloadButton.className = 'button button-secondary shell-download';
  downloadButton.append(createIcon('download', { size: 16 }));
  const downloadLabel = document.createElement('span');
  downloadLabel.textContent = pictureWord('Download');
  downloadButton.append(downloadLabel);
  downloadButton.setAttribute('aria-label', downloadLabel.textContent); // the word goes where there is no room for it

  actions.append(settingsWrap, downloadButton);
  topbar.append(brand, centerGroup, actions);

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

  const startTitle = document.createElement(import.meta.env.PHOTO_APP ? 'h1' : 'h2');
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
  startPrivacy.textContent = 'Your picture stays on this device.';

  const startError = document.createElement('p');
  startError.className = 'shell-start-error';
  startError.setAttribute('role', 'alert');
  startError.hidden = true;

  startCard.append(startError, startIcon, startTitle, openButton, startHint, startPrivacy); // what just happened comes first
  // While Google Play alone has the app, an iPhone isn't offered an Android phone's.
  if (appLink && !phone && (appLink.dataset.android === undefined || /Android/i.test(navigator.userAgent))) {
    const touch = window.matchMedia('(pointer: coarse) and (hover: none)');
    const syncLink = () => {
      if (!touch.matches && document.activeElement === appLink) openButton.focus();
      appLink.hidden = !touch.matches;
    };
    startCard.append(appLink);
    syncLink();
    touch.addEventListener('change', syncLink, { signal });
  }

  // Picture viewport
  const viewport = document.createElement('div');
  viewport.className = 'shell-viewport';
  viewport.hidden = true;

  const canvas = document.createElement('canvas');
  canvas.className = 'shell-canvas';
  canvas.setAttribute('role', 'img');

  function createOverlay(): HTMLElement {
    const element = document.createElement('div');
    element.className = 'shell-overlay';
    return element;
  }
  let overlay = createOverlay();

  viewport.append(canvas, overlay);

  /** Gives the next tool an overlay of its own, so nothing the last one put or listens for on it stays. */
  function renewOverlay(): void {
    const { width, height, transform } = overlay.style;
    overlay.remove();
    overlay = createOverlay();
    Object.assign(overlay.style, { width, height, transform });
    viewport.append(overlay);
  }

  // What a tool subscribes to while it opens: one that throws part-way returns no cleanup, so the shell stops these.
  let openingStops: (() => void)[] | null = null;
  const whileOpening = (stop: () => void) => {
    openingStops?.push(stop);
    return stop;
  };
  const toolEditor: Editor = Object.assign(Object.create(editor) as Editor, {
    onChange: (listener: Parameters<Editor['onChange']>[0]) => whileOpening(editor.onChange(listener)),
  });

  const sharedView: Omit<View, 'overlay'> = {
    pictureToScreen(point) {
      const mapped = mapPictureToScreen(drawn, point);
      return { x: mapped.x - overlayOrigin.x, y: mapped.y - overlayOrigin.y };
    },
    screenToPicture: (point) =>
      mapScreenToPicture(drawn, { x: point.x + overlayOrigin.x, y: point.y + overlayOrigin.y }),
    onViewChange(listener) {
      viewListeners.add(listener);
      return whileOpening(() => viewListeners.delete(listener));
    },
  };

  // Error banner for errors while a picture is already open; before that they show on the start card (showError)
  const errorBanner = document.createElement('div');
  errorBanner.className = 'shell-error';
  errorBanner.setAttribute('role', 'alert');
  errorBanner.hidden = true;

  const errorIcon = createIcon('circle-alert', { size: 16 });
  const errorText = document.createElement('span');
  const errorMessage = document.createElement('span');
  const errorQuestion = document.createElement('span');
  errorQuestion.className = 'shell-question';
  errorText.append(errorMessage, ' ', errorQuestion);
  const errorDismiss = document.createElement('button');
  errorDismiss.type = 'button';
  errorDismiss.className = 'button button-icon shell-error-dismiss';
  errorDismiss.setAttribute('aria-label', 'Dismiss message');
  errorDismiss.title = 'Dismiss message';
  errorDismiss.append(createIcon('x', { size: 16 }));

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
    const { floating, title, hint } = startScreen({ layout: currentLayout, finePointer: finePointer.matches });
    startTitle.textContent = title;
    startHint.hidden = !hint;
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

  type MenuHandle = { wrap: HTMLElement; button: HTMLButtonElement; isOpen(): boolean; setOpen(open: boolean, focus?: boolean): void };
  let openMenu: MenuHandle | null = null;

  function wireMenu(wrap: HTMLElement, button: HTMLButtonElement, menu: HTMLElement, items: HTMLElement[]): MenuHandle {
    let opened = false;
    const setOpen = (next: boolean, moveFocus = false) => {
      if (next && openMenu && openMenu !== handle) openMenu.setOpen(false);
      opened = next;
      menu.hidden = !next;
      button.setAttribute('aria-expanded', String(next));
      openMenu = next ? handle : openMenu === handle ? null : openMenu;
      if (next && moveFocus) items[0]?.focus();
    };
    button.addEventListener('click', () => setOpen(!opened), { signal });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' && !opened) { event.preventDefault(); setOpen(true, true); }
    }, { signal });
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false); button.focus(); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const cur = items.indexOf(document.activeElement as HTMLElement);
        items[cur === -1 ? 0 : (cur + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    }, { signal });
    const handle: MenuHandle = { wrap, button, isOpen: () => opened, setOpen };
    return handle;
  }

  const settingsMenuHandle = wireMenu(settingsWrap, settingsButton, settingsMenu, menuItems);
  const zoomMenuHandle = wireMenu(zoomWrap, zoomButton, zoomMenu, zoomItemButtons);

  // True while a question waits, with Open anyway as its answer. Plain messages come and go beside it.
  let asks = false;
  /** The styles give a question its room by this: Safari misses words that come into a box it has drawn when only :has() looks for them. */
  function setAsks(waits: boolean): void {
    asks = waits;
    if (waits) root.dataset.asks = 'true';
    else delete root.dataset.asks;
  }
  /** One about the picture on the stage goes with it, and no other does. */
  let isAboutPicture = false;
  // Where messages show: on the start card, then over the picture.
  let messageBox: HTMLElement | null = null;

  /** Takes a plain message away and leaves the question. */
  function clearMessage(): void {
    errorMessage.replaceChildren();
    if (!asks) startError.hidden = errorBanner.hidden = true;
  }

  function clearError(): void {
    errorQuestion.replaceChildren();
    setAsks(false);
    clearMessage();
  }

  function answerButton(label: string, onPress: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button-secondary';
    button.textContent = label;
    button.addEventListener('click', onPress);
    return button;
  }

  /** Shows a message; one with a button is a question. */
  function showError(message: string, button?: HTMLButtonElement, aboutPicture = false): void {
    const text = document.createElement('span');
    text.textContent = message;
    if (button) {
      text.append(' ', button);
      setAsks(true);
      isAboutPicture = aboutPicture;
    }
    (button ? errorQuestion : errorMessage).replaceChildren(text);
    const box = editor.picture() ? errorBanner : startError;
    // Once, not at each message: a button taken out and put back loses the keyboard.
    if (box !== messageBox) box.replaceChildren(errorIcon, errorText, errorDismiss);
    messageBox = box;
    box.hidden = false;
    if (box === startError) box.scrollIntoView({ block: 'nearest' });
  }

  function updateDownloadButton(): void {
    const hasPicture = editor.picture() !== null;
    const toolWaiting = activeTool !== null && hasWaitingToolAction(panelBody);
    const isMain = hasPicture && !toolWaiting;

    downloadButton.disabled = !hasPicture || isExporting;
    downloadButton.classList.toggle('button-main', isMain);
    downloadButton.classList.toggle('button-secondary', !isMain);
  }

  function syncZoomDisplay(): void {
    const hasPicture = editor.picture() !== null;
    const text = hasPicture ? formatZoom(zoomNow()) : '100%';
    zoomLabel.textContent = text;
    zoomButton.disabled = !hasPicture;
    zoomButton.setAttribute('aria-label', `Zoom, ${text}`);
    if (!hasPicture && zoomMenuHandle.isOpen()) zoomMenuHandle.setOpen(false);
  }

  function notifyView(): void {
    syncZoomDisplay();
    // The canvas counts screen pixels; with the density, that says the overlay's size too.
    const now = JSON.stringify([view, drawn, overlayOrigin, canvas.width, canvas.height, densityNow()]);
    if (now === lastNotified) return;
    lastNotified = now;
    for (const listener of viewListeners) listener({ ...view });
  }

  const stageMargin = () =>
    currentLayout === 'wide' || currentLayout === 'medium' ? DEFAULT_STAGE_MARGIN : COMPACT_STAGE_MARGIN;

  const densityNow = () => window.devicePixelRatio || 1;
  const zoomNow = () => view.scale * densityNow();

  /** The picture and the stage it is drawn on, or null while there is no picture or no room for it. */
  function measure() {
    const picture = editor.picture();
    const density = densityNow();
    // The browser draws a box from the screen pixel nearest its start to the one nearest its end, so its size alone
    // can't say how many it gets. (0.001: half a pixel rounds up, also when it comes out a digit short.)
    const pixel = (at: number) => Math.round(at * density + 0.001);
    const drawnLength = (start: number, length: number) => (pixel(start + length) - pixel(start)) / density;
    const box = viewport.getBoundingClientRect();
    const width = drawnLength(box.left, box.width);
    const height = drawnLength(box.top, box.height);
    if (!picture || width <= 0 || height <= 0) return null;
    const pic = { width: picture.bitmap.width, height: picture.bitmap.height };
    return { picture, pic, stage: { width, height, density } };
  }

  function resetToFit(): void {
    if (!editor.picture()) return;
    view = { ...view, fitted: true };
    redraw();
  }

  function zoomTo(zoom: number, anchor?: Point): void {
    const now = measure();
    if (!now) return;
    const { pic, stage } = now;
    const center = { x: stage.width / 2, y: stage.height / 2 };
    const next = zoomAt(view, zoom / stage.density, anchor ?? center, pic, stage, stageMargin());
    // A zoom that changes nothing but the last digits must not stop the picture from re-fitting.
    if (Math.abs(next.scale / view.scale - 1) < 1e-9) return;
    view = next;
    redraw();
  }

  function zoomByStep(direction: 1 | -1): void {
    zoomTo(stepZoom(zoomNow(), direction));
  }

  function redraw(): void {
    const now = measure();
    if (!now) { syncZoomDisplay(); return; }
    const { picture, pic, stage } = now;
    const margin = stageMargin();
    view = view.fitted ? fitView(pic, stage, margin) : clampView(view, pic, stage, margin);

    // Draw only the visible slice so zoomed-in canvases stay within stage bounds.
    const { density } = stage;
    const { whole, seen } = placePicture(view, pic, stage);
    drawn = {
      x: whole.left / density, y: whole.top / density,
      scaleX: whole.width / pic.width / density, scaleY: whole.height / pic.height / density,
    };
    overlayOrigin = { x: seen.left / density, y: seen.top / density };
    for (const { style } of [canvas, overlay]) {
      style.width = `${seen.width / density}px`;
      style.height = `${seen.height / density}px`;
      style.transform = `translate(${overlayOrigin.x}px, ${overlayOrigin.y}px)`;
    }
    canvas.width = seen.width;
    canvas.height = seen.height;
    canvas.setAttribute('aria-label', `${picture.name}, ${pic.width} by ${pic.height} pixels`);

    const context = canvas.getContext('2d');
    if (context) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      drawPicture(
        canvas, context, picture.bitmap, { ...whole, left: whole.left - seen.left, top: whole.top - seen.top }, zoomNow(),
      );
    }
    notifyView();
  }

  function syncEditorState(change?: EditorChange): void {
    if (change === 'open') count('open');
    if (change === 'commit' && activeTool) count(activeTool.id);
    const picture = editor.picture();
    // A sideways swipe is the browser's Back, which would lose an open picture.
    document.documentElement.style.overscrollBehaviorX = picture ? 'none' : '';
    openButton.hidden = picture !== null;
    openAnotherButton.hidden = !picture;
    const busy = editor.busy();
    busyLine.textContent = busy ?? '';
    busyLine.dataset.busy = busy ? 'true' : 'false';
    noteAtStake(busy !== null ? 'job' : editor.isUnsaved() ? 'changes' : null);

    const viewBackdrop = editor.backdrop();
    if (viewBackdrop.kind === 'colour') {
      canvas.style.backgroundImage = 'none';
      canvas.style.backgroundColor = viewBackdrop.colour;
    } else {
      canvas.style.backgroundImage = '';
      canvas.style.backgroundColor = '';
    }

    if (picture) {
      if (change === 'open') {
        resetGestures();
        view = { ...view, fitted: true };
      }
      // A plain message goes once the picture changes; progress and backdrop changes leave it. A question stays until
      // it is answered or another picture opens, so a job finishing can't take Open anyway away.
      const pictureChanged = change !== 'busy' && change !== 'backdrop';
      if (change === 'open' || (pictureChanged && isAboutPicture)) clearError();
      else if (pictureChanged) clearMessage();
      fileName.textContent = picture.name;
      fileName.hidden = false;
      if (appLink && document.activeElement === appLink) openAnotherButton.focus();
      startCard.hidden = true;
      viewport.hidden = false;
      if (pictureChanged) redraw();
    } else {
      resetGestures();
      view = { scale: 1, x: 0, y: 0, fitted: true };
      fileName.textContent = '';
      fileName.hidden = true;
      viewport.hidden = true;
      startCard.hidden = false;
      notifyView();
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

  /**
   * Makes a change that the open tool still holds; false when there is no room for it. Never on a picture that is lost: nothing would
   * come of it, and Redo may still hold one that shows.
   */
  const finishChange = () => {
    const bitmap = activeCleanup?.finish && editor.picture()?.bitmap;
    return bitmap && isLost(bitmap) ? undefined : activeCleanup?.finish?.();
  };

  function closeActiveTool(): void {
    if (activeCleanup) {
      try {
        // A change that waits is made: Undo takes it back in one press; lost, it would have to be set again. When there
        // is no room for it the tool closes all the same: the way out is Resize, another tool.
        if (finishChange() === false) {
          showError(`This picture is too large for this ${pictureWord('browser')}, so ${activeTool?.name} wasn't applied. Resize it first, then try again.`);
        }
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
    renewOverlay();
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

    const stops: (() => void)[] = (openingStops = []);
    try {
      // Its own overlay, not the current one: a tool that draws late, once closed, draws where nothing shows.
      activeCleanup = nextTool.open(panelBody, toolEditor, { ...sharedView, overlay });
    } catch (error) {
      console.error('shell.tool_open_failed', { id: nextTool.id, error });
      for (const stop of stops) stop();
      renewOverlay();
      const failNote = document.createElement('p');
      failNote.textContent = errorMessageOf(error, 'This tool could not be opened.');
      panelBody.replaceChildren(failNote);
    }
    openingStops = null;

    updateDownloadButton();
    redraw();
  }

  function triggerOpenDialog(): void {
    fileInput.click();
  }

  /** The picture as it shows, with a change that the open tool hasn't made yet; null without one, when that fails, and when it is lost. */
  const finishedPicture = () => {
    const picture = finishChange() === false ? null : editor.picture();
    return picture && !isLost(picture.bitmap) ? picture : null;
  };

  async function triggerDownload(): Promise<void> {
    if (isExporting) return;
    const picture = finishedPicture();
    if (!picture) return;

    const stillCurrent = () => !signal.aborted && editor.picture()?.bitmap === picture.bitmap;
    isExporting = true;
    updateDownloadButton();
    try {
      if (options.onDownload) {
        await options.onDownload(picture);
      } else {
        const blob = await exportPicture(picture.bitmap, { format: 'png' });
        if (!stillCurrent()) return;
        const saved = await saveFile(blob, downloadName(picture.name, 'png'));
        if (saved && stillCurrent()) editor.markSaved(picture.bitmap);
      }
    } catch (error) {
      if (!stillCurrent() || isLost(picture.bitmap)) return;
      console.error('shell.download_failed', error);
      showError(errorMessageOf(error, `Could not ${pictureWord('download')} this picture. Try again.`));
    } finally {
      isExporting = false;
      updateDownloadButton();
    }
  }

  let copies = 0;
  async function triggerCopy(): Promise<void> {
    const picture = finishedPicture();
    if (!picture) return;
    clearMessage();
    const copy = ++copies;
    try {
      await copyPicture(picture);
      editor.markSaved(picture.bitmap);
    } catch (error) {
      console.error('shell.copy_failed', error);
      // A large picture takes a while: another may be open by now, or this one copied again.
      if (copy !== copies || editor.picture()?.bitmap !== picture.bitmap || isLost(picture.bitmap)) return;
      showError(`This ${pictureWord('browser')} wouldn't copy the picture. Use ${pictureWord('Download')} instead.`);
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

  function showOpenError(error: OpenError, file: File | Promise<File>, accepted: Accepted = {}) {
    if (error.code === 'heic') count('heic-note');
    if (!isQuestion(error)) return showError(error.message);
    showError(error.message.replace('downloaded', pictureWord('downloaded')), answerButton('Open anyway', () => openPicture(file, error.code === 'too-large'
      ? { ...accepted, tooLarge: true }
      : { ...accepted, losing: editor.picture()?.bitmap })));
  }

  function showLoss(): void {
    console.warn('shell.picture_lost');
    // Beside a question about another picture, which has its own answer, the words stand alone.
    const file = asks && !isAboutPicture ? undefined : editor.picture()?.file;
    const what = `The original is safe${editor.isUnsaved() ? ', but unsaved changes are gone' : ''}.`;
    showError(`The open picture was lost, most likely because this ${pictureWord('browser')}'s memory was full. ${what}`, file && answerButton('Open the original',
      () => openPicture(file, { losing: editor.picture()?.bitmap, tooLarge: true })), true);
  }

  const onFileChange = () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) void openPicture(file);
  };

  async function openPicture(file: File | Promise<File>, accepted: Accepted = {}) {
    clearError(); // the last file's message or question is over
    try {
      await openFile(file, editor, accepted, finishChange);
    } catch (error) {
      if (!isQuestion(error)) console.error('shell.open_failed', error);
      showOpenError(error as OpenError, file, accepted);
    }
  }

  function syncPanCursor(): void {
    if (panId !== null) viewport.dataset.pan = 'dragging';
    else if (spaceHeld && editor.picture()) viewport.dataset.pan = 'ready';
    else delete viewport.dataset.pan;
  }

  function resetGestures(): void {
    panId = null;
    lastPan = null;
    touches.clear();
    pinchStart = null;
    syncPanCursor();
  }

  const stagePoint = (event: { clientX: number; clientY: number }): Point => {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const pinchOf = (): Pinch | null => {
    if (touches.size !== 2) return null;
    const [a, b] = Array.from(touches.values()) as [Point, Point];
    return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.hypot(b.x - a.x, b.y - a.y) };
  };

  // The browser's own "Leave site?" question, for a tab closed, reloaded or sent elsewhere. Safari on iPhone never asks it.
  window.addEventListener('beforeunload', (event) => {
    if (editor.isUnsaved()) event.preventDefault();
  }, { signal });
  // Left for good. One that Back may still bring keeps its note, for the browser may let go of it before that.
  window.addEventListener('pagehide', (event) => { if (!event.persisted) noteAtStake(null); }, { signal });
  // Safari doesn't heed overscroll-behavior for a trackpad's Back (WebKit bug 240183), so with a picture open no sideways
  // swipe reaches the browser, from the panel or a dialog either. The tool bar, wider than a phone, is scrolled here.
  window.addEventListener('wheel', (event) => {
    if (!editor.picture() || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    if (rail.contains(event.target as Node)) rail.scrollLeft += wheelPixels(event.deltaX, event.deltaMode);
  }, { passive: false, signal });
  viewport.addEventListener('wheel', (event) => {
    const now = measure();
    if (!now) return;
    // Even at Fit, where it does nothing: neither the page's zoom nor its scrolling is for the picture.
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      zoomTo(zoomNow() * wheelZoomFactor(event.deltaY, event.deltaMode), stagePoint(event));
    } else if (!view.fitted) {
      const delta = { x: -wheelPixels(event.deltaX, event.deltaMode), y: -wheelPixels(event.deltaY, event.deltaMode) };
      view = panView(view, delta, now.pic, now.stage);
      redraw();
    }
  }, { passive: false, signal });
  viewport.addEventListener('pointerdown', (event) => {
    if (!editor.picture()) return;
    if (event.pointerType === 'touch') {
      touches.set(event.pointerId, stagePoint(event));
      const pinch = pinchOf();
      pinchStart = pinch ? { view, pinch } : null;
      if (touches.size === 2) {
        for (const id of touches.keys()) viewport.setPointerCapture?.(id);
      }
    } else if (event.button === 1 || (event.button === 0 && spaceHeld)) {
      event.preventDefault();
      panId = event.pointerId;
      lastPan = { x: event.clientX, y: event.clientY };
      viewport.setPointerCapture?.(event.pointerId);
      syncPanCursor();
    }
  }, { signal });
  viewport.addEventListener('pointermove', (event) => {
    const now = measure();
    if (!now) return;
    const { pic, stage } = now;
    if (event.pointerType === 'touch') {
      if (!touches.has(event.pointerId)) return;
      touches.set(event.pointerId, stagePoint(event));
      const next = pinchOf();
      if (!next || !pinchStart) return;
      event.preventDefault();
      view = pinchView(pinchStart.view, pinchStart.pinch, next, pic, stage, stageMargin());
      redraw();
    } else if (event.pointerId === panId && lastPan) {
      view = panView(view, { x: event.clientX - lastPan.x, y: event.clientY - lastPan.y }, pic, stage);
      lastPan = { x: event.clientX, y: event.clientY };
      redraw();
    }
  }, { signal });
  // Touch screens may have no Fit button, so pinching out to about Fit is the way back to it.
  function snapToFit(): void {
    const now = measure();
    if (now && view.scale <= fitView(now.pic, now.stage, stageMargin()).scale * 1.02) resetToFit();
  }
  const endPointer = (event: PointerEvent) => {
    if (event.pointerType === 'touch') {
      touches.delete(event.pointerId);
      const pinched = pinchStart !== null && touches.size < 2;
      const pinch = pinchOf();
      pinchStart = pinch ? { view, pinch } : null;
      if (pinched) snapToFit();
    } else if (event.pointerId === panId) {
      panId = null; lastPan = null; syncPanCursor();
    }
  };
  window.addEventListener('pointerup', endPointer, { signal });
  window.addEventListener('pointercancel', endPointer, { signal });
  window.addEventListener('keyup', (event) => {
    if (event.code === 'Space' || event.key === ' ') { spaceHeld = false; syncPanCursor(); }
  }, { signal });
  window.addEventListener('blur', () => {
    spaceHeld = false;
    resetGestures();
  }, { signal });

  const onDocumentPointerDown = (event: PointerEvent) => {
    if (openMenu && !openMenu.wrap.contains(event.target as Node)) openMenu.setOpen(false);
  };

  const onWindowKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && openMenu) {
      const button = openMenu.button;
      openMenu.setOpen(false);
      button.focus();
      return;
    }

    if ((event.code === 'Space' || event.key === ' ') && !event.ctrlKey && !event.metaKey && !event.altKey
      && editor.picture() && !isInteractiveTarget(event.target) && !isInteractiveTarget(document.activeElement)) {
      event.preventDefault();
      if (!spaceHeld) { spaceHeld = true; syncPanCursor(); }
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

    if (action === 'copy') {
      if (!editor.picture() || window.getSelection()?.toString()) return;
      event.preventDefault();
      if (!event.repeat) void triggerCopy();
      return;
    }
    if (action.startsWith('zoom-')) {
      if (!editor.picture()) return;
      event.preventDefault();
      if (action === 'zoom-in') zoomByStep(1);
      else if (action === 'zoom-out') zoomByStep(-1);
      else if (action === 'zoom-fit') resetToFit();
      else if (action === 'zoom-100') zoomTo(1);
      return;
    }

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
    const now = windowSize();
    const field = isEditableTarget(document.activeElement) ? document.activeElement : null;
    // Without the focus the window gets lower to share the screen with another app. A keyboard may close in steps after its
    // field was left.
    const typing = window.matchMedia('(pointer: coarse)').matches && document.hasFocus() && !!(field ?? root.dataset.keyboard);
    const taken = keyboardTook(laidOut, now, typing);
    if (taken > LAYOUT_BREAKPOINTS.leastKeyboard) {
      root.dataset.keyboard = 'up';
      field?.scrollIntoView({ block: 'nearest' }); // the settings around it got lower
    } else {
      delete root.dataset.keyboard;
    }
    if (!taken) {
      laidOut = now;
      currentLayout = pickLayout(now.width, now.height);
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
  for (const button of [openButton, openAnotherButton]) button.addEventListener('click', onOpenClick, { signal });
  downloadButton.addEventListener('click', onDownloadClick);
  panelClose.addEventListener('click', onPanelCloseClick);
  if (phone === 'android') document.addEventListener('phone-back', event => {
    if (anythingOverPage()) return; // the phone closes that by itself
    const menu = openMenu;
    if (menu) { menu.setOpen(false); menu.button.focus(); }
    else if (activeTool) onPanelCloseClick();
    else return;
    event.preventDefault();
  }, { signal });
  errorDismiss.addEventListener('click', onErrorDismissClick);
  fileInput.addEventListener('change', onFileChange);
  document.addEventListener('pointerdown', onDocumentPointerDown);
  window.addEventListener('keydown', onWindowKeyDown);
  window.addEventListener('resize', onWindowResize);
  finePointer.addEventListener('change', syncStartScreen);
  document.documentElement.addEventListener('dragenter', onDragEnter);
  document.documentElement.addEventListener('dragleave', onDragLeave);
  document.documentElement.addEventListener('drop', onDragFinish);

  const stopDropAndPaste = attachDropAndPaste(document.documentElement, editor, showOpenError, clearError, finishChange);
  const stopEditor = editor.onChange(syncEditorState);
  watchPicture(editor, signal, showLoss);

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

  // A window dragged to a screen of another density keeps its size, so no resize says that the screen's pixels changed.
  const watchDensity = () => {
    const query = window.matchMedia(`(resolution: ${densityNow()}dppx)`);
    query.addEventListener('change', () => { watchDensity(); redraw(); }, { once: true, signal });
  };
  watchDensity();

  const lost = lostInStop(); // before the first sync, which takes the note away
  syncStartScreen();
  syncSettingsMenu();
  syncEditorState();
  if (lost) {
    const why = `most likely because this ${pictureWord('browser')}'s memory was full.`;
    showError(lost === 'job'
      ? `The editor was stopped while it worked, ${why} Open your picture again. If that happens twice, try a smaller picture or a device with more memory.`
      : `The editor was stopped, ${why} Unsaved changes are gone. Open your picture again.`);
  }

  return {
    openPicture(arriving) {
      // The picture is what they want to see now, whatever stands over the editor.
      for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.close();
      return openPicture(arriving.catch((cause) => {
        throw new OpenError('broken', "Photo couldn't read this picture. Open it from here instead.", { cause });
      }));
    },
    selectTool,
    redraw,
    pictureToScreen: (point) => mapPictureToScreen(drawn, point),
    screenToPicture: (point) => mapScreenToPicture(drawn, point),
    onViewChange(listener) {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    destroy() {
      closeActiveTool();
      stopEditor();
      stopDropAndPaste();
      document.documentElement.style.overscrollBehaviorX = '';
      panelObserver.disconnect();
      resizeObserver?.disconnect();
      viewAbort.abort();
      viewListeners.clear();
      undoButton.removeEventListener('click', onUndoClick);
      redoButton.removeEventListener('click', onRedoClick);
      downloadButton.removeEventListener('click', onDownloadClick);
      panelClose.removeEventListener('click', onPanelCloseClick);
      errorDismiss.removeEventListener('click', onErrorDismissClick);
      fileInput.removeEventListener('change', onFileChange);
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
