/**
 * The Halloween clipart (bats, ghost, pumpkin, spider, web): on by default (Kiroween), switched
 * with the pumpkin button, remembered in this browser. It only adds decorations; colours do not change.
 */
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
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function onSkinChange(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
