import { createContext, useContext } from 'react';

// The authentication context. AuthProvider (./AuthProvider.jsx) fills it.
export const AuthContext = createContext(null);

// Custom hook for accessing authentication functionality.
export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider');
  }

  return context;
}
