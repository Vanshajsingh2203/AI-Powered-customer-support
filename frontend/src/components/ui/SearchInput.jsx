import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';

import { useDebounce } from '../../hooks/useDebounce';
import { cx } from '../../lib/cx';
import { Input } from './Field';
import Button from './Button';
import styles from './SearchInput.module.css';

/**
 * Search box that reports its value after the user pauses typing.
 * `value` is the committed search (e.g. from the URL); typing updates a
 * local draft, and `onSearch` fires with the debounced draft.
 */
function SearchInput({ value = '', onSearch, placeholder = 'Search…', label = 'Search', className, delay = 350 }) {
  const [draft, setDraft] = useState(value);
  const [lastValue, setLastValue] = useState(value);
  const debounced = useDebounce(draft, delay);

  // Keep the box in sync when the committed value changes elsewhere
  // (for example the URL changes through the back button).
  if (value !== lastValue) {
    setLastValue(value);
    setDraft(value);
  }

  useEffect(() => {
    const next = debounced.trim();
    if (next !== value.trim()) onSearch(next);
    // Only react to the user's debounced typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  return (
    <div className={cx(styles.search, className)} role="search">
      <Input
        type="search"
        icon={Search}
        value={draft}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            onSearch(draft.trim());
          }
          if (event.key === 'Escape' && draft) {
            event.stopPropagation();
            setDraft('');
            onSearch('');
          }
        }}
        trailing={
          draft ? (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              icon={X}
              label="Clear search"
              onClick={() => {
                setDraft('');
                onSearch('');
              }}
            />
          ) : null
        }
      />
    </div>
  );
}

export default SearchInput;
