import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { ToastProvider } from './components/Toaster'
import './styles.css'

// While typing on a phone, hide floating chrome (tab bar, camera button) so it doesn't ride on top of the keyboard.
const isField = (el) => el?.matches?.('input:not([type=range]):not([type=file]):not([type=checkbox]), textarea, select')
document.addEventListener('focusin', (e) => {
  if (isField(e.target) && matchMedia('(pointer: coarse)').matches) document.documentElement.classList.add('kb-open')
})
document.addEventListener('focusout', () => {
  setTimeout(() => { if (!isField(document.activeElement)) document.documentElement.classList.remove('kb-open') }, 50)
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>
)
