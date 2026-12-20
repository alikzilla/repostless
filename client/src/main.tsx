import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { GAME_TITLE } from '@rg/shared';
import './index.css';
import { RepostIcon } from './ui/kit';

const Host = lazy(() => import('./routes/Host'));
const Board = lazy(() => import('./routes/Board'));
const Join = lazy(() => import('./routes/Join'));
const Play = lazy(() => import('./routes/Play'));

function Home() {
  return (
    <div className="grid h-full place-items-center p-8">
      <div className="max-w-md space-y-6 text-center">
        <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-brand">
          <RepostIcon size={34} />
        </span>
        <h1 className="text-5xl font-black">{GAME_TITLE}</h1>
        <p className="text-dim">На экране крутится репост или лайк одного из вас. Угадайте с телефонов, чей он.</p>
        <div className="flex flex-col gap-3">
          <Link to="/host" className="rounded-2xl bg-brand py-4 text-lg font-bold">
            Я ведущий: создать игру
          </Link>
          <Link to="/join" className="rounded-2xl bg-white/10 py-4 text-lg font-bold">
            Я игрок: войти по коду
          </Link>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/host" element={<Host />} />
          <Route path="/board" element={<Board />} />
          <Route path="/join" element={<Join />} />
          <Route path="/play" element={<Play />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
