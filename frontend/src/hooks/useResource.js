import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Loads data with loading / error state and a reload function.
 *
 * `loader` is an async function that returns the data.
 * `key` is a string (or number) describing the inputs; when it changes the
 * data is loaded again. Responses from an outdated key are ignored, so a
 * slow earlier request can never overwrite newer results.
 */
export function useResource(loader, key) {
  const [state, setState] = useState({
    data: null,
    loading: true,
    error: null,
    settledKey: undefined, // which key the current data/error belongs to
  });
  const [version, setVersion] = useState(0);

  // Always call the latest loader without re-running the effect for it.
  const loaderRef = useRef(loader);

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      setState((previous) => ({ ...previous, loading: true, error: null }));

      try {
        const data = await loaderRef.current();
        if (!cancelled) setState({ data, loading: false, error: null, settledKey: key });
      } catch (error) {
        if (!cancelled) setState((previous) => ({ ...previous, loading: false, error, settledKey: key }));
      }
    };

    run();

    return () => {
      cancelled = true;
    };
  }, [key, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);

  // Lets a page update its local copy after a successful mutation.
  const setData = useCallback((updater) => {
    setState((previous) => ({
      ...previous,
      data: typeof updater === 'function' ? updater(previous.data) : updater,
    }));
  }, []);

  // True once the result for the *current* key has arrived.
  const settled = state.settledKey === key && !state.loading;

  return { ...state, settled, reload, setData };
}
