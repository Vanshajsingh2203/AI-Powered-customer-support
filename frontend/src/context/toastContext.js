import { createContext } from 'react';

// Holds the toast() function. Provided by <ToastProvider>, read with useToast().
export const ToastContext = createContext(null);
