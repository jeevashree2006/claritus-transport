import { useState } from 'react';
import './Logo.css';

/**
 * Company logo (white + orange artwork, made for dark backgrounds).
 * Files live in client/public/brand/ - replace them to change the logo everywhere.
 * If a file can't be loaded, a simple text mark is shown instead.
 *
 * Props:
 *   variant  'full'  - emblem + wordmark (default)
 *            'mark'  - emblem only (collapsed sidebar, small spaces)
 *   size     'sm' | 'md' | 'lg'  - controls the logo height
 *   crispTagline  true: show the logo without its small "WASTE MANAGEMENT COMPANY" line and write that
 *                 line as real text under it instead. At sidebar size the line in the logo is only a few
 *                 pixels tall; text stays readable.
 */
// Sharp vector logo traced from the official Claritas Recyclers artwork (claritas-logo.jpg): same shapes and
// colours, transparent background, crisp at any size. The original JPG stays in public/brand/.
export const LOGO_SRC = '/brand/claritas-logo-sharp.svg';
// Same logo without its small "WASTE MANAGEMENT COMPANY" line (the full emblem is kept).
export const LOGO_NOTAG_SRC = '/brand/claritas-logo-sharp-notag.svg';
export const LOGO_MARK_SRC = '/brand/claritas-mark.svg';

export function Logo({ variant = 'full', size = 'md', className = '', crispTagline = false }) {
  const [failed, setFailed] = useState(false);
  const classes = ['logo', `logo--${variant}`, `logo--${size}`, className].filter(Boolean).join(' ');

  if (failed) {
    return (
      <span className={`${classes} logo--fallback`} role="img" aria-label="Claritas">
        <span className="logo__fallback-mark" aria-hidden="true">
          C
        </span>
        {variant === 'full' && (
          <span className="logo__fallback-text" aria-hidden="true">
            Claritas
          </span>
        )}
      </span>
    );
  }

  if (variant === 'full' && crispTagline) {
    return (
      <span className={`${classes} logo--crisp`} role="img" aria-label="Claritas Recyclers - Waste management company">
        <img src={LOGO_NOTAG_SRC} alt="" className="logo__img" onError={() => setFailed(true)} />
        <span className="logo__tagline" aria-hidden="true">
          Waste Management Company
        </span>
      </span>
    );
  }

  return (
    <span className={classes}>
      <img
        src={variant === 'mark' ? LOGO_MARK_SRC : LOGO_SRC}
        alt="Claritas"
        className="logo__img"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

export default Logo;
