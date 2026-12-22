import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster, toast } from 'sonner';
import './styles.css';
import { App } from './App';
import { enableTheme, registerToast } from './lib/bridge';

registerToast((type, title, description) => toast[type](title, { description }));

async function start() {
  await enableTheme();
  const root = createRoot(document.getElementById('root')!);
  // DEV ONLY: the preview chrome (module switcher, theme toggle) is tree-shaken from production builds.
  const Shell = import.meta.env.MODE === 'preview' ? (await import('../preview/PreviewShell')).PreviewShell : null;
  root.render(
    <StrictMode>
      {Shell ? (
        <Shell>
          <App />
        </Shell>
      ) : (
        <App />
      )}
      <Toaster position="bottom-right" richColors closeButton />
    </StrictMode>,
  );
}

void start();
