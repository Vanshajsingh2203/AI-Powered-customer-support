import { useEffect, useRef } from 'react';

// Closes a popover or menu when the user clicks outside it or presses Escape.
export function useDismiss({ open, onDismiss, refs }) {
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event) => {
      const inside = refs.some((ref) => ref.current?.contains(event.target));
      if (!inside) onDismissRef.current?.();
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onDismissRef.current?.({ restoreFocus: true });
      }
    };

    // Escape is caught in the capture phase so that a popover inside a
    // dialog or drawer closes on its own, without closing its parent.
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
    // refs is a stable list of ref objects supplied by the caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}
