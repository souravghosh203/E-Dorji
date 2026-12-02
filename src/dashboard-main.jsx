import React from 'react';
import { createRoot } from 'react-dom/client';
import Dashboard from './Dashboard.jsx';
import './dashboard.css';

const mount = document.getElementById('dashboard-root');
if (mount) createRoot(mount).render(<Dashboard role={mount.dataset.role || 'customer'} />);
