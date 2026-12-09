export const notificationRefresh = 'bettertrade:notifications-changed';
export const notificationCount = 'bettertrade:notification-count';
export const notificationReconcileMs = 5 * 60000;

export function publishNotificationCount(count: number) {
  window.dispatchEvent(new CustomEvent(notificationCount, { detail: count }));
}
