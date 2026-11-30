import { cx } from '../../lib/cx';
import { Skeleton } from './Skeleton';
import styles from './DataTable.module.css';

/**
 * Table for desktop that turns into a card list on small screens.
 *
 * columns: [{ key, header, render(row), width, align, hideBelow: 'lg' | 'xl', truncate }]
 *   truncate: the column takes the remaining width and its text is cut off
 *   with an ellipsis instead of stretching the table past its container.
 * renderCard(row): content of a row on mobile.
 * onRowClick(row): makes the whole row clickable. Each row should still
 *   contain a real link or button so keyboard users can open it.
 */
function DataTable({
  columns,
  rows,
  getRowKey = (row) => row.id,
  onRowClick,
  renderCard,
  loading = false,
  skeletonRows = 6,
  empty,
  caption,
  className,
  isRowHighlighted,
}) {
  const handleRowClick = (event, row) => {
    if (!onRowClick) return;
    // Let links, buttons and inputs inside the row do their own thing.
    if (event.target.closest('a, button, input, select, textarea, label')) return;
    onRowClick(row);
  };

  const showEmpty = !loading && rows.length === 0;

  return (
    <div className={cx(styles.wrapper, className)}>
      <table className={cx(styles.table, renderCard && styles.hideOnMobile)}>
        {caption && <caption className="visually-hidden">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                style={{ width: column.width, textAlign: column.align }}
                className={cx(column.hideBelow && styles[`hide-${column.hideBelow}`], column.truncate && styles.truncate)}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: skeletonRows }, (_, index) => (
              <tr key={`skeleton-${index}`} className={styles.skeletonRow}>
                {columns.map((column, columnIndex) => (
                  <td key={column.key} className={cx(column.hideBelow && styles[`hide-${column.hideBelow}`], column.truncate && styles.truncate)}>
                    <Skeleton width={columnIndex === 0 ? '78%' : '56%'} height={columnIndex === 0 ? 14 : 12} />
                    {columnIndex === 0 && <Skeleton width="44%" height={10} style={{ marginTop: 8 }} />}
                  </td>
                ))}
              </tr>
            ))}

          {!loading &&
            rows.map((row) => (
              <tr
                key={getRowKey(row)}
                className={cx(onRowClick && styles.clickable, isRowHighlighted?.(row) && styles.highlighted)}
                onClick={(event) => handleRowClick(event, row)}
              >
                {columns.map((column) => (
                  <td
                    key={column.key}
                    style={{ textAlign: column.align }}
                    className={cx(column.hideBelow && styles[`hide-${column.hideBelow}`], column.truncate && styles.truncate)}
                  >
                    {column.render ? column.render(row) : row[column.key]}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>

      {renderCard && (
        <ul className={styles.cards}>
          {loading &&
            Array.from({ length: Math.min(skeletonRows, 4) }, (_, index) => (
              <li key={`skeleton-${index}`} className={styles.card}>
                <Skeleton width="70%" />
                <Skeleton width="40%" height={10} style={{ marginTop: 10 }} />
              </li>
            ))}
          {!loading &&
            rows.map((row) => (
              <li
                key={getRowKey(row)}
                className={cx(styles.card, onRowClick && styles.clickable, isRowHighlighted?.(row) && styles.highlighted)}
                onClick={(event) => handleRowClick(event, row)}
              >
                {renderCard(row)}
              </li>
            ))}
        </ul>
      )}

      {showEmpty && empty}
    </div>
  );
}

export default DataTable;
