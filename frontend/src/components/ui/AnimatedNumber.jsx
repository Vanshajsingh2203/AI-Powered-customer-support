import { useEffect, useRef, useState } from 'react';

import { formatNumber } from '../../lib/format';

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Counts up smoothly to `value` (skipped when reduced motion is preferred).
function AnimatedNumber({ value, format = formatNumber, duration = 600 }) {
  const [display, setDisplay] = useState(prefersReducedMotion() ? value : 0);
  const fromRef = useRef(0);

  useEffect(() => {
    if (!Number.isFinite(value)) return undefined;

    if (prefersReducedMotion()) {
      const frame = requestAnimationFrame(() => setDisplay(value));
      fromRef.current = value;
      return () => cancelAnimationFrame(frame);
    }

    const from = fromRef.current;
    const start = performance.now();
    let frame;

    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setDisplay(from + (value - from) * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
      else fromRef.current = value;
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  if (!Number.isFinite(value)) return format(value);

  const isWhole = Number.isInteger(value);
  return format(isWhole ? Math.round(display) : display);
}

export default AnimatedNumber;
