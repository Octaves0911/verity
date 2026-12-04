/** The Halloween skin: on by default (Kiroween), switchable, remembered in this browser. */
export type Skin = 'halloween' | 'plain';

const KEY = 'verity:skin';
const EVENT = 'verity:skin';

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
  document.documentElement.dataset.skin = skin;
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function onSkinChange(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/**
 * Runs before the page paints (inlined in the layout), so the skin never flashes in late.
 * Kept tiny and self-contained: it cannot import anything.
 */
export const SKIN_BOOT_SCRIPT = `try{document.documentElement.dataset.skin=localStorage.getItem('${KEY}')==='plain'?'plain':'halloween'}catch(e){document.documentElement.dataset.skin='halloween'}`;
