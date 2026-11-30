import { useResource } from '../../hooks/useResource';
import { TICKET_STATUSES } from './constants';

/**
 * Counts tickets per status using the existing paginated list endpoint:
 * one small request per status with limit=1, reading `total`.
 * The backend has no per-status summary endpoint for customers or agents.
 *
 * fetcher: e.g. getCustomerTickets or getAssignedTickets
 * Returns { counts: { ALL, OPEN, ... }, loading, error, reload }.
 */
export function useStatusCounts(fetcher, { statuses = TICKET_STATUSES, params = {}, key = '' } = {}) {
  const paramsKey = JSON.stringify(params);

  const { data, loading, error, reload } = useResource(async () => {
    const requests = [undefined, ...statuses].map((status) =>
      fetcher({ ...params, status, page: 1, limit: 1 }).then((response) => response.total ?? 0)
    );
    const [all, ...totals] = await Promise.all(requests);
    const counts = { ALL: all };
    statuses.forEach((status, index) => {
      counts[status] = totals[index];
    });
    return counts;
  }, `${key}|${paramsKey}`);

  return { counts: data || {}, loading, error, reload };
}
