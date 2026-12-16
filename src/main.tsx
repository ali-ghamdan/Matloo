import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DirectionProvider } from '@base-ui/react/direction-provider'
import './index.css'
import App from './App.tsx'
import { AppErrorBoundary } from './components/chrome/AppErrorBoundary.tsx'
import { initRuntimePlatform } from './lib/platform.ts'

function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <DirectionProvider direction="rtl">
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      </DirectionProvider>
    </StrictMode>,
  )
}

void initRuntimePlatform().finally(render)
