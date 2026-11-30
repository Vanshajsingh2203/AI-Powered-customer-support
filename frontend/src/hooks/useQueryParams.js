import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Keeps list filters in the URL query string (?status=OPEN&page=2).
 *
 * Filters survive refreshes, can be shared as links and work with the
 * browser back button. `defaults` must be a constant object defined outside
 * the component; numeric defaults make the value parse as a number.
 */
export function useQueryParams(defaults) {
  const [searchParams, setSearchParams] = useSearchParams();

  const values = useMemo(() => {
    const result = { ...defaults };

    Object.keys(defaults).forEach((name) => {
      const raw = searchParams.get(name);
      if (raw === null) return;

      if (typeof defaults[name] === 'number') {
        const parsed = Number.parseInt(raw, 10);
        result[name] = Number.isFinite(parsed) && parsed > 0 ? parsed : defaults[name];
      } else {
        result[name] = raw;
      }
    });

    return result;
  }, [defaults, searchParams]);

  // Changing any filter resets pagination to the first page.
  const update = useCallback(
    (changes) => {
      setSearchParams(
        () => {
          // Start from the address bar, not from the last render: a delayed
          // call (e.g. the debounced search box) must not undo a filter that
          // was changed a moment earlier.
          const next = new URLSearchParams(window.location.search);

          Object.entries(changes).forEach(([name, value]) => {
            if (value === '' || value === null || value === undefined || value === defaults[name]) {
              next.delete(name);
            } else {
              next.set(name, String(value));
            }
          });

          if (!('page' in changes)) next.delete('page');
          return next;
        },
        { replace: true }
      );
    },
    [defaults, setSearchParams]
  );

  return [values, update];
}
