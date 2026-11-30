import { isSameDay } from '../../lib/format';

// Messages from the same sender within this window are shown as one group.
const GROUP_WINDOW_MS = 5 * 60 * 1000;

/**
 * Turns a flat, time-ordered message list into timeline items:
 *   { type: 'day', key, date }
 *   { type: 'group', key, senderId, senderName, senderRole, isInternal, messages }
 * A group never mixes public replies and internal notes.
 */
export function buildTimeline(messages) {
  const items = [];
  let lastDate = null;
  let group = null;

  messages.forEach((message) => {
    if (!lastDate || !isSameDay(lastDate, message.created_at)) {
      items.push({ type: 'day', key: `day-${message.id}`, date: message.created_at });
      group = null;
    }
    lastDate = message.created_at;

    const isInternal = message.is_internal === true;
    const canJoin =
      group &&
      group.senderId === message.sender_id &&
      group.isInternal === isInternal &&
      new Date(message.created_at) - new Date(group.lastAt) < GROUP_WINDOW_MS;

    if (canJoin) {
      group.messages.push(message);
      group.lastAt = message.created_at;
      return;
    }

    group = {
      type: 'group',
      key: `group-${message.id}`,
      senderId: message.sender_id,
      senderName: message.sender_name,
      senderRole: message.sender_role,
      isInternal,
      messages: [message],
      lastAt: message.created_at,
    };
    items.push(group);
  });

  return items;
}
