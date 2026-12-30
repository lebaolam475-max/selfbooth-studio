import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { StaffApp } from './staff/StaffApp';

const pathname = window.location.pathname;
const isStaffRoute = pathname === '/staff' || pathname.startsWith('/staff/');

if (!isStaffRoute && pathname === '/') {
  window.history.replaceState({}, '', '/admin');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isStaffRoute ? <StaffApp /> : <App />}</StrictMode>
);
