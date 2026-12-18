import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/global.css';
import { applyTheme, savedTheme } from './theme/themes';

// Paint with the company theme this browser last saw (also used on the login page);
// the signed-in layout then checks the current one with the server.
applyTheme(savedTheme());

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
