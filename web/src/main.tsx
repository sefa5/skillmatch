import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// Small screens: stacked tables show the column name before each value
new MutationObserver(() => {
  for (const c of document.querySelectorAll<HTMLTableCellElement>('.stack td:not([data-l])')) {
    let i = 0, p: Element | null = c; while ((p = p.previousElementSibling)) i += (p as HTMLTableCellElement).colSpan;
    c.dataset.l = (c.closest('table') as HTMLTableElement).rows[0].cells[i]?.textContent || '';
  }
}).observe(document, { childList: true, subtree: true });

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
