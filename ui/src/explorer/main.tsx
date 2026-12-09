import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ExplorerApp } from './ExplorerApp';
import './explorer.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode><ExplorerApp /></StrictMode>,
);
