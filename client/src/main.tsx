import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './index.css';
import Landing from './routes/Landing';

const Host = lazy(() => import('./routes/Host'));
const Board = lazy(() => import('./routes/Board'));
const Join = lazy(() => import('./routes/Join'));
const How = lazy(() => import('./routes/How'));
const Privacy = lazy(() => import('./routes/Privacy'));
const Play = lazy(() => import('./routes/Play'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/host" element={<Host />} />
          <Route path="/board" element={<Board />} />
          <Route path="/join" element={<Join />} />
          <Route path="/play" element={<Play />} />
          <Route path="/how" element={<How />} />
          <Route path="/privacy" element={<Privacy />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
