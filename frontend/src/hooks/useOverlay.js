import { useEffect, useRef } from 'react';

// Overlays that are currently open, newest last. Only the top one reacts
// to Escape and traps focus, so a confirm dialog inside a drawer works.
const openOverlays = [];

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusable(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE)).filter(
    (element) => !element.hasAttribute('inert') && element.offsetParent !== null
  );
}

/**
 * Accessibility behaviour shared by dialogs and drawers:
 * - moves focus inside when opened and restores it when closed
 * - keeps Tab / Shift+Tab inside the overlay
 * - closes on Escape
 * - locks page scrolling while open
 */
export function useOverlay({ open, onClose, containerRef, initialFocusRef }) {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return undefined;

    const token = {};
    openOverlays.push(token);

    const previouslyFocused = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Focus after the overlay has rendered.
    const focusTimer = window.setTimeout(() => {
      const container = containerRef.current;
      if (!container) return;

      const target = initialFocusRef?.current || getFocusable(container)[0] || container;
      target.focus({ preventScroll: true });
    }, 0);

    const handleKeyDown = (event) => {
      if (openOverlays[openOverlays.length - 1] !== token) return;

      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') return;

      const container = containerRef.current;
      if (!container) return;

      const focusable = getFocusable(container);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);

      const index = openOverlays.indexOf(token);
      if (index !== -1) openOverlays.splice(index, 1);

      if (openOverlays.length === 0) {
        document.body.style.overflow = previousOverflow;
      }

      if (previouslyFocused instanceof HTMLElement) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, containerRef, initialFocusRef]);
}
