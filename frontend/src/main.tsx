import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './App.css' 

const EMPTY_INITIAL_DATA = {
  nodes: [],
  links: []
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* Передаем заглушку в пропсы компонента */}
    <App data={EMPTY_INITIAL_DATA} />
  </React.StrictMode>,
)
