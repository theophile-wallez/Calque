import React from 'react';
import { createRoot } from 'react-dom/client';
import { getSettings } from '../shared/storage';
import { DEFAULT_SETTINGS } from '../shared/types';
import { Options } from './Options';

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  void getSettings()
    .catch(() => DEFAULT_SETTINGS)
    .then((initialSettings) => {
      root.render(
        <React.StrictMode>
          <Options initialSettings={initialSettings} />
        </React.StrictMode>
      );
    });
}
