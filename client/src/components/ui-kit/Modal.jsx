import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Button } from './Button';
import './Modal.css';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Dialog. Render it only while it should be open:
 *   {open && <Modal title="Edit" onClose={() => setOpen(false)} footer={<Button>Save</Button>}>...</Modal>}
 *
 * Props:
 *   variant  'center' (default) | 'side' (slides in from the right)
 *   size     'sm' | 'md' | 'lg'
 * Closes on Escape, overlay click and the close button.
 * Pass onClose={undefined} while it must stay open (e.g. while saving); the X button is then hidden.
 */
export function Modal({ title, onClose, footer, children, variant = 'center', size = 'md' }) {
  const titleId = useId();
  const dialogRef = useRef(null);

  // Keep the latest onClose in a ref, so an inline prop does not re-run the effect
  // (re-running it stole focus from inputs on every keystroke).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    dialogRef.current?.focus();
    document.body.classList.add('no-scroll');

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        onCloseRef.current?.();
        return;
      }
      // Keep Tab / Shift+Tab inside the dialog.
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (items.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = dialogRef.current.contains(active);
      if (event.shiftKey && (active === first || active === dialogRef.current || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.classList.remove('no-scroll');
      previouslyFocused?.focus?.();
    };
  }, []);

  return createPortal(
    <div className={`modal-overlay modal-overlay--${variant}`} onMouseDown={() => onCloseRef.current?.()}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`modal modal--${variant} modal--${size}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal__header">
          <h2 id={titleId} className="modal__title">
            {title}
          </h2>
          {/* No close button while the dialog can't be closed (e.g. while saving). */}
          {onClose && <Button variant="ghost" size="sm" icon={X} onClick={onClose} aria-label="Close" />}
        </header>
        <div className="modal__body">{children}</div>
        {footer && <footer className="modal__footer">{footer}</footer>}
      </div>
    </div>,
    document.body
  );
}

export default Modal;
