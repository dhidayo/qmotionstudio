import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import BinView from '@/library/BinView';

/* The Bin's page on its own (D-220), for tests/visual/bin.spec.ts until the library page shows it. */
const host = document.getElementById('main');
if (host !== null) createRoot(host).render(<StrictMode><BinView /></StrictMode>);
