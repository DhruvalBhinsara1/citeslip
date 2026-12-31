import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { applySettings, loadSettings } from './settings.js'
import './index.css'

applySettings(loadSettings())
createRoot(document.getElementById('root')).render(<App />)
