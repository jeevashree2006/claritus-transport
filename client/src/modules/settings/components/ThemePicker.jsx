/**
 * Settings > Theme: colour swatches instead of a dropdown. Picking one previews it on the whole
 * app at once; it is kept only when the section is saved (leaving without saving goes back).
 */
import { useEffect } from 'react';
import { Check } from 'lucide-react';
import { applyTheme, savedTheme, THEME_OPTIONS } from '../../../theme/themes';

export default function ThemePicker({ value, onChange, disabled, labelId }) {
  // Live preview of the picked theme.
  useEffect(() => {
    applyTheme(value);
  }, [value]);

  // Leaving the section: show the saved company theme again (an unsaved pick is dropped).
  useEffect(() => () => applyTheme(savedTheme()), []);

  return (
    <div className="theme-picker" role="radiogroup" aria-labelledby={labelId}>
      {THEME_OPTIONS.map((t) => {
        const selected = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`theme-picker__option${selected ? ' theme-picker__option--selected' : ''}`}
            onClick={() => onChange(t.value)}
            disabled={disabled}
          >
            <span className="theme-picker__preview" aria-hidden="true">
              <span className="theme-picker__menu" style={{ background: `linear-gradient(180deg, ${t.colors[0]}, ${t.colors[1]})` }} />
              <span className="theme-picker__page">
                <span className="theme-picker__bar" style={{ background: `linear-gradient(90deg, ${t.colors[0]}, ${t.colors[1]})` }} />
                <span className="theme-picker__card" />
                <span className="theme-picker__button" style={{ background: t.colors[2] }} />
              </span>
              {selected && (
                <span className="theme-picker__tick">
                  <Check size={14} strokeWidth={3} />
                </span>
              )}
            </span>
            <span className="theme-picker__label">
              {t.label}
              {t.value === 'charcoal' && <span className="theme-picker__default">Default</span>}
            </span>
            <span className="theme-picker__note">{t.note}</span>
          </button>
        );
      })}
    </div>
  );
}
