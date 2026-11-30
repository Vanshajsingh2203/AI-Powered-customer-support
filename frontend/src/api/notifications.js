import api from './axios';

// Notifications belonging to the logged-in user (newest first).
export const getNotifications = async () => {
  const response = await api.get('/notifications/');
  return response.data;
};

// { unread_count }
export const getUnreadNotificationCount = async () => {
  const response = await api.get('/notifications/unread-count');
  return response.data;
};

export const markNotificationRead = async (notificationId) => {
  const response = await api.patch(`/notifications/${notificationId}/read`);
  return response.data;
};

// { message, updated_count }
export const markAllNotificationsRead = async () => {
  const response = await api.patch('/notifications/read-all');
  return response.data;
};
