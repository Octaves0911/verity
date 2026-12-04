/**
 * The look of the app. "halloween" is Halloween Night: the dark theme with the Halloween clipart
 * (bats, ghost, pumpkin, spider, web, fog). "plain" is Daylight: the light theme, no clipart.
 * Halloween Night is the default (Kiroween); the pumpkin button switches, and the choice is
 * remembered in this browser. Only the look changes, never what the app does.
 */
export type Skin = 'halloween' | 'plain';

const KEY = 'verity:skin';
const EVENT = 'verity:skin';

/** The value of `data-theme` on <html> for a skin. */
export const themeOf = (skin: Skin) => (skin === 'halloween' ? 'night' : 'day');

export function currentSkin(): Skin {
  try {
    return localStorage.getItem(KEY) === 'plain' ? 'plain' : 'halloween';
  } catch {
    return 'halloween';
  }
}

export function setSkin(skin: Skin): void {
  try {
    localStorage.setItem(KEY, skin);
  } catch {
    // Without storage the choice lasts for this page only.
  }
  document.documentElement.dataset.theme = themeOf(skin);
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function onSkinChange(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/**
 * Runs before the page paints (inlined in the layout), so the theme never flashes in late.
 * Self-contained on purpose: it cannot import anything.
 */
export const THEME_BOOT_SCRIPT = `try{document.documentElement.dataset.theme=localStorage.getItem('${KEY}')==='plain'?'day':'night'}catch(e){}`;
