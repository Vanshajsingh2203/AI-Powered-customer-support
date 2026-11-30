import { ChevronLeft, ChevronRight } from 'lucide-react';

import { formatNumber } from '../../lib/format';
import { cx } from '../../lib/cx';
import Button from './Button';
import styles from './Pagination.module.css';

// Page numbers to show around the current page: 1 … 4 5 6 … 12
function getPages(page, totalPages) {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);

  const pages = new Set([1, totalPages, page - 1, page, page + 1]);
  const sorted = [...pages].filter((value) => value >= 1 && value <= totalPages).sort((a, b) => a - b);
  const result = [];

  sorted.forEach((value, index) => {
    if (index > 0 && value - sorted[index - 1] > 1) result.push(`gap-${value}`);
    result.push(value);
  });

  return result;
}

function Pagination({ page, totalPages, total, pageSize, onChange, disabled = false, className }) {
  if (!total) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  return (
    <nav className={cx(styles.pagination, className)} aria-label="Pagination">
      <p className={styles.summary}>
        Showing <strong>{formatNumber(start)}–{formatNumber(end)}</strong> of <strong>{formatNumber(total)}</strong>
      </p>

      {totalPages > 1 && (
        <div className={styles.controls}>
          <Button
            size="sm"
            variant="ghost"
            icon={ChevronLeft}
            iconOnly
            label="Previous page"
            disabled={disabled || page <= 1}
            onClick={() => onChange(page - 1)}
            tooltipSide="top"
          />
          <div className={styles.pages}>
            {getPages(page, totalPages).map((value) =>
              typeof value === 'string' ? (
                <span key={value} className={styles.gap} aria-hidden="true">…</span>
              ) : (
                <button
                  key={value}
                  type="button"
                  className={cx(styles.page, value === page && styles.current)}
                  aria-current={value === page ? 'page' : undefined}
                  aria-label={`Page ${value}`}
                  disabled={disabled}
                  onClick={() => onChange(value)}
                >
                  {value}
                </button>
              )
            )}
          </div>
          <span className={styles.compactPage}>
            {page} / {totalPages}
          </span>
          <Button
            size="sm"
            variant="ghost"
            icon={ChevronRight}
            iconOnly
            label="Next page"
            disabled={disabled || page >= totalPages}
            onClick={() => onChange(page + 1)}
            tooltipSide="top"
          />
        </div>
      )}
    </nav>
  );
}

export default Pagination;
