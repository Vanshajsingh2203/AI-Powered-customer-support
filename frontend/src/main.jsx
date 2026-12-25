
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Styles load in this order so each layer can refine the one before it:
// font -> Bootstrap -> legacy globals -> design tokens -> base -> components.
import '@fontsource-variable/inter'
import 'bootstrap/dist/css/bootstrap.min.css'
import 'bootstrap/dist/js/bootstrap.bundle.min.js'

import './index.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'

import App from './App.jsx'
import ToastProvider from './components/ui/ToastProvider.jsx'
import { AuthProvider } from './context/AuthProvider.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AuthProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </AuthProvider>
  </StrictMode>,
)
