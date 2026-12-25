import { createRoot } from 'react-dom/client'
import './index.css'
import './hoodak.css'
import './mail.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
    <App />
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    })
}
