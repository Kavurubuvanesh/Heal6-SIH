import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'framer-motion'
import './index.css'
import './App.css'
import App from './App.jsx'
import { ThemeProvider } from './context/ThemeContext'
import { initErrorReporting } from './services/errorReporting'

initErrorReporting()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </MotionConfig>
  </StrictMode>,
)

