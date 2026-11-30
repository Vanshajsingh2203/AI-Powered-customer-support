import api from './axios';

// Admin overview: totals, tickets by status / priority, average closure
// hours, agent workload and recent tickets.
export const getAnalyticsOverview = async () => {
  const response = await api.get('/admin/analytics/overview');
  return response.data;
};
