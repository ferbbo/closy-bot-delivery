import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ScreenBoundary } from '../shell/ScreenBoundary.js';
import '../shell/styles.css';
import { AdminApp } from './AdminApp.js';

const root = document.getElementById('root');
if (root === null) {
  throw new Error('admin.html no tiene el elemento #root');
}

createRoot(root).render(
  <StrictMode>
    <ScreenBoundary>
      <AdminApp />
    </ScreenBoundary>
  </StrictMode>,
);
