/**
 * Colour themes for Settings > Theme. Each theme only swaps the brand colours defined in
 * styles/theme.css; status colours (success, warning, danger, info) stay the same in every theme.
 *
 * The chosen theme is stored as the setting "appearance.theme" on the server (one theme for the
 * whole company) and cached in this browser, so the login page and the first paint use it too.
 */
export const DEFAULT_THEME = 'blue';
const CACHE_KEY = 'claritas.theme';

// s1-s3: top bar / menu (dark to lighter); p: buttons and links; pt: brand colour as text on white.
const PALETTES = {
  charcoal: { label: 'Charcoal + Orange', note: 'The logo’s colours', s1: '#15171c', s2: '#22262f', s3: '#2e3440', p: '#f47320', ph: '#d9620f', ps: '#fff1e6', pt: '#b2490a', bg: '#f6f4f1', top: '#f3ece4', border: '#e8e2db', hover: '#faf6f1', mt: '#d6d2cc', mm: '#c4bdb4', accent: '#ff9a57', g1: '#f47320', g2: '#e8452c' },
  blue: { label: 'Blue', note: 'Deep blue and bright blue (default)', s1: '#0c2a5e', s2: '#144094', s3: '#1b55b0', p: '#408dfb', ph: '#2f78e6', ps: '#eaf2ff', pt: '#1a56b8', bg: '#f2f6fc', top: '#e3ecfa', border: '#dde6f3', hover: '#f1f5fc', mt: '#c9d6ef', mm: '#b9c8e6', accent: '#8fc0ff', g1: '#1a4fb0', g2: '#3d86f5' },
  teal: { label: 'Deep Teal', note: 'Calm and professional', s1: '#073b3a', s2: '#0b5551', s3: '#0f6e66', p: '#0f9d8a', ph: '#0b8574', ps: '#e3f6f2', pt: '#0a6b5e', bg: '#f1f8f6', top: '#e2f1ec', border: '#d8ebe6', hover: '#eef7f4', mt: '#c8e6df', mm: '#a6d2c8', accent: '#5fd6c2', g1: '#0f9d8a', g2: '#0b6f8f' },
  forest: { label: 'Forest Green', note: 'Eco and recycling', s1: '#0f2f1f', s2: '#17452d', s3: '#1e5c3b', p: '#2e9e5b', ph: '#24834b', ps: '#e6f6ec', pt: '#1d6e3f', bg: '#f3f8f4', top: '#e3f0e7', border: '#dbeadf', hover: '#eef7f1', mt: '#cfe6d7', mm: '#a9cfb6', accent: '#7fd8a0', g1: '#2e9e5b', g2: '#157a55' },
  purple: { label: 'Royal Purple', note: 'Modern and premium', s1: '#1e1240', s2: '#2d1b63', s3: '#3d2585', p: '#7c4dff', ph: '#6a3be6', ps: '#f0eaff', pt: '#5a2fd0', bg: '#f6f4fc', top: '#ebe5f8', border: '#e4def5', hover: '#f3f0fb', mt: '#d8d0f2', mm: '#b6aadd', accent: '#b69cff', g1: '#7c4dff', g2: '#c04de0' },
  wine: { label: 'Wine', note: 'Bold and different', s1: '#3a0d1c', s2: '#561428', s3: '#701b35', p: '#c2185b', ph: '#a3134c', ps: '#fde8f0', pt: '#9c1149', bg: '#fbf5f7', top: '#f6e6ec', border: '#f0dfe5', hover: '#fbf0f4', mt: '#f0d2dc', mm: '#d9aebc', accent: '#ff8ab3', g1: '#c2185b', g2: '#f47320' },
  slate: { label: 'Slate + Orange', note: 'Clean and neutral', s1: '#1f2937', s2: '#2b3646', s3: '#374357', p: '#f47320', ph: '#d9620f', ps: '#fff1e6', pt: '#b2490a', bg: '#f4f5f7', top: '#e9ebef', border: '#e2e5ea', hover: '#f2f4f7', mt: '#d3d8e0', mm: '#aab3c0', accent: '#ff9a57', g1: '#374357', g2: '#f47320' },
  navyorange: { label: 'Navy + Orange', note: 'Blue menu, orange actions', s1: '#0c2a5e', s2: '#144094', s3: '#1b55b0', p: '#f47320', ph: '#d9620f', ps: '#fff1e6', pt: '#b2490a', bg: '#f4f6fb', top: '#e6ecf7', border: '#dde6f3', hover: '#f1f5fc', mt: '#c9d6ef', mm: '#b9c8e6', accent: '#ff9a57', g1: '#144094', g2: '#f47320' },
  black: { label: 'Black + Orange', note: 'Strong, high contrast', s1: '#000000', s2: '#111111', s3: '#1c1c1c', p: '#f47320', ph: '#d9620f', ps: '#fff1e6', pt: '#b2490a', bg: '#f5f5f5', top: '#ececec', border: '#e5e5e5', hover: '#f2f2f2', mt: '#dddddd', mm: '#b5b5b5', accent: '#ff9a57', g1: '#111111', g2: '#f47320' },
};

const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

/** [{ value, label, note, colors: [menu, middle, brand] }] for the Settings picker. */
export const THEME_OPTIONS = Object.entries(PALETTES).map(([value, t]) => ({
  value,
  label: t.label,
  note: t.note,
  colors: [t.s1, t.s3, t.p, t.g2],
}));

export const isTheme = (key) => Object.prototype.hasOwnProperty.call(PALETTES, key);

function cssFor(t) {
  return `:root{
--color-primary:${t.p};--color-primary-hover:${t.ph};--color-primary-soft:${t.ps};--color-primary-text:${t.pt};
--color-secondary:${t.s1};--color-secondary-light:${t.s3};--color-secondary-deep:${t.s1};--color-on-secondary-muted:${t.mm};
--color-bg:${t.bg};--color-border:${t.border};--color-hover:${t.hover};--color-focus-ring:rgba(${hexToRgb(t.p)}, 0.35);
--color-menu-bg:linear-gradient(180deg, ${t.s1} 0%, ${t.s2} 55%, ${t.s3} 100%);
--color-topbar-bg:linear-gradient(90deg, ${t.s1} 0%, ${t.s2} 55%, ${t.s3} 100%);
--color-menu-text:${t.mt};--color-menu-active-bg:rgba(${hexToRgb(t.p)}, 0.2);--color-menu-accent:${t.accent};
--color-page-tint:rgba(${hexToRgb(t.p)}, 0.1);--color-page-top:${t.top};
--brand-gradient-from:${t.g1};--brand-gradient-to:${t.g2};
}`;
}

/** Applies a theme to the page now. The default theme is what theme.css already holds. */
export function applyTheme(key) {
  const name = isTheme(key) ? key : DEFAULT_THEME;
  let el = document.getElementById('app-theme');
  if (name === DEFAULT_THEME) {
    el?.remove();
  } else {
    if (!el) {
      el = document.createElement('style');
      el.id = 'app-theme';
      document.head.appendChild(el);
    }
    el.textContent = cssFor(PALETTES[name]);
  }
  document.documentElement.dataset.theme = name;
  return name;
}

/** The last theme saved for the company, as cached in this browser. */
export function savedTheme() {
  try {
    const key = localStorage.getItem(CACHE_KEY);
    return isTheme(key) ? key : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** Remember the company theme in this browser and apply it. */
export function rememberTheme(key) {
  const name = applyTheme(key);
  try {
    localStorage.setItem(CACHE_KEY, name);
  } catch {
    /* private mode: the theme still applies for this visit */
  }
  return name;
}
