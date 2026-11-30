import { useContext } from 'react';

import { ToastContext } from '../context/toastContext';

/**
 * const toast = useToast();
 * toast.success('Ticket created');
 * toast.error('Could not send', { description: message });
 */
export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
