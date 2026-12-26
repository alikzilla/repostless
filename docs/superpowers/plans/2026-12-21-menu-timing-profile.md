# Меню, честное нажатие, карточка «Это вы?», экран ведущего — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** меню как в Свояке, время реакции не зависит от сети, гость подтверждает свой TikTok-профиль карточкой, экран ведущего переделан через frontend-design.

**Architecture:** честное нажатие — порт `svoyak/server/src/engine/buzz.ts` (`adjustBuzzTime`) и `svoyak/client/src/net/reaction.ts`: телефон шлёт `reactionMs`, `RoomCore` сверяет его с пингом соединения и отдаёт движку уже скорректированную метку. Профиль: скрапер печатает строку `PROFILE {...}` в stderr сразу после разбора профиля, агент шлёт облаку `profile`, `RoomCore` пишет его игроку. UI — React-экраны в `client/src/routes`.

**Tech Stack:** TypeScript, Cloudflare Workers + Durable Objects, React 19 + Vite + Tailwind, vitest; Python 3 + Playwright + pytest (скрапер, `uv`).

**Spec:** `docs/superpowers/specs/2026-12-21-menu-timing-profile-design.md`

## Global Constraints

- Только облако. Никакого Wi-Fi/локального режима в меню. Переключатель лобби «На общем экране / Каждый на телефоне» остаётся.
- Нигде в интерфейсе нет логотипа или названия TikTok.
- Владелец текущего поста не попадает ни в одну проекцию до раскрытия; новые поля (`profile`, `confirmed`, `reactionMs`, пинг) не уходят на клиенты сверх описанного.
- Неподтверждённый игрок не блокирует старт (`startCheck` не трогаем).
- Ник меняется только в лобби.
- Весь интерфейс на русском; шрифты Onest (текст) и Unbounded (`font-display`), знак `LogoMark` из `client/src/ui/kit.tsx`.
- Ветка `feat/menu-timing-profile`. В `feat/app` не пушить: он выкладывается на Cloudflare автоматически.
- После каждой задачи зелёные: `npm test`, `npm run typecheck`; после задачи 4 ещё `(cd scraper && uv run pytest)`.

## Review Focus

1. Старый телефон (закэшированный клиент после выкладки) шлёт `clientAt` без `reactionMs` — голос принимается по времени прихода на сервер, а не отклоняется. Тест в задаче 2.
2. Голос сразу после переподключения, когда замеров пинга ещё нет, — используется `DEFAULT_RTT_MS`, а не 0 и не бесконечность. Тест в задаче 1.
3. Пауза посреди голосования: после снятия паузы очки за ту же реакцию те же, что без паузы; телефон не считает время, пока кнопки погашены. Тесты в задачах 1 и 3.
4. Профиль пришёл после того, как игрок сменил ник, — игнорируется (ник не совпал). Тест в задаче 5.
5. Аватар пустой или ссылка протухла — карточка и лобби ведущего показывают инициалы, а не битую картинку. Проверка в задачах 6 и 7 (`onError` у `<img>`).

---

### Task 1: Честная метка голоса (сервер, чистые функции)

**Files:**
- Create: `server/src/timing.ts`
- Modify: `server/src/engine.ts` (`togglePause`, ~строка 423)
- Test: `server/test/timing.test.ts`, `server/test/engine.test.ts`

**Interfaces:**
- Produces:
  - `export const JITTER_SLACK_MS = 100; export const DEFAULT_RTT_MS = 250; export const MAX_TRUSTED_RTT_MS = 1500; export const RTT_SAMPLES = 10;`
  - `export function rttOf(samples: readonly number[]): number` — минимум из образцов, без образцов `DEFAULT_RTT_MS`, не больше `MAX_TRUSTED_RTT_MS`.
  - `export function adjustVoteTime(a: { reactionMs: number | null | undefined; openedAt: number; receivedAt: number; rttMs: number }): number | 'early'` — `null` → `'early'`; `undefined`/не конечное число → `receivedAt` (старый клиент); иначе формула из спеки: `openedAt + min(elapsed, max(elapsed − rtt − JITTER_SLACK_MS, reactionMs))`, `elapsed = max(0, receivedAt − openedAt)`.
  - `togglePause` при снятии паузы во время голосования сдвигает `voteOpenAt` на длительность паузы вместе с `deadline`.

- [ ] **Step 1: Write the failing tests** (`server/test/timing.test.ts`)

```ts
it('честная реакция принимается как есть', () => {
  expect(adjustVoteTime({ reactionMs: 800, openedAt: 10_000, receivedAt: 11_200, rttMs: 300 })).toBe(10_800);
});
it('реакция не дольше, чем прошло на сервере', () => {
  expect(adjustVoteTime({ reactionMs: 5_000, openedAt: 10_000, receivedAt: 11_000, rttMs: 100 })).toBe(11_000);
});
it('жулик выигрывает не больше пинга и запаса', () => {
  // прошло 2000, пинг 200: быстрее 2000-200-100 = 1700 нельзя
  expect(adjustVoteTime({ reactionMs: 0, openedAt: 10_000, receivedAt: 12_000, rttMs: 200 })).toBe(11_700);
});
it('null — нажал, когда кнопки не горели', () => {
  expect(adjustVoteTime({ reactionMs: null, openedAt: 10_000, receivedAt: 11_000, rttMs: 100 })).toBe('early');
});
it('старый клиент без reactionMs — время прихода', () => {
  expect(adjustVoteTime({ reactionMs: undefined, openedAt: 10_000, receivedAt: 11_000, rttMs: 100 })).toBe(11_000);
});
it('rttOf: минимум, без замеров — DEFAULT_RTT_MS, сверху MAX_TRUSTED_RTT_MS', () => {
  expect(rttOf([300, 120, 500])).toBe(120);
  expect(rttOf([])).toBe(DEFAULT_RTT_MS);
  expect(rttOf([4000, 5000])).toBe(MAX_TRUSTED_RTT_MS);
});
```

И в `server/test/engine.test.ts`: тест «пауза не съедает очки» — открыть голосование в `t=2000`, пауза в `t=4000`, снять в `t=14_000`, голос с меткой `at = voteOpenAt + 2000` (то есть `r.voteOpenAt` после снятия паузы `+ 2000`) даёт те же очки, что `scoreFor(2000+2000, 2000, timerMs)` без паузы; и `r.voteOpenAt === 12_000` после снятия паузы.

- [ ] **Step 2: Run** `npx vitest run server/test/timing.test.ts server/test/engine.test.ts` — Expected: FAIL (нет модуля `timing.ts`, `voteOpenAt` не сдвинут).
- [ ] **Step 3: Implement** `server/src/timing.ts` по Interfaces и сдвиг `voteOpenAt` в `togglePause`.
- [ ] **Step 4: Run** те же тесты — PASS; `npm test` — PASS.
- [ ] **Step 5: Commit** `feat(timing): честная метка голоса по реакции телефона`

---

### Task 2: Пинг до телефона и новый `player:vote` (RoomCore + протокол)

**Files:**
- Modify: `shared/src/index.ts` (`ClientToServer`: `'clock:ping'` отвечает `{ t: number; probe: string }`, новое `'clock:probe': (p: { probe: string }) => void`, `player:vote` — `{ code; token; targetId; reactionMs: number | null }`)
- Modify: `server/src/room/RoomCore.ts` (`ConnectionData`, `handle`, `dispatch` → `player:vote`, `fireAlarm` боты)
- Test: `server/test/roomCore.test.ts`

**Interfaces:**
- Consumes: `adjustVoteTime`, `rttOf`, `RTT_SAMPLES` из Task 1.
- Produces:
  - `ConnectionData` получает `probes?: Record<string, number>` (не больше 4 ожидающих) и `rtts?: number[]` (последние `RTT_SAMPLES`). Хранятся через `setData`, поэтому переживают гибернацию объекта.
  - `clock:ping` → ответ `{ t: now, probe }`, где `probe` — возрастающая строка; `clock:probe { probe }` без ответа пишет образец `now − sentAt`.
  - `player:vote`: `at = adjustVoteTime({ reactionMs: d.reactionMs, openedAt: r.voteOpenAt, receivedAt: now, rttMs: rttOf(conn.rtts) })`; `'early'` → `GameError('Голосование ещё не открыто')`; иначе `E.vote(room, p.id, targetId, at, now)` (сигнатура движка не меняется). Голосование ещё не открыто (`voteOpenAt === null`) — прежняя ошибка движка.
  - Боты: `E.vote(room, botId, target.id, now, now)` — без изменений.

- [ ] **Step 1: Write the failing tests** (в `roomCore.test.ts`, на хелпере `world()`):
  - `clock:ping` отвечает объектом с `t` и `probe`; после `clock:probe` с этим `probe` через 120 мс (двигаем `now`) у соединения `getData().rtts` равно `[120]`.
  - Голос с `reactionMs: 1000`, пришедший через 3000 мс после открытия, при пинге 120: метка `voteOpenAt + 2780` (быстрее 3000 − 120 − 100 = 2780 нельзя). После раскрытия `gains[voter] === E.scoreFor(voteOpenAt + 2780, voteOpenAt, timerMs)`. Второй голос с `reactionMs: 2900` при тех же условиях — метка `voteOpenAt + 2900`.
  - Голос с `reactionMs: null` → `{ ok: false, error: 'Голосование ещё не открыто' }`.
  - Старый клиент: `{ clientAt: 4_100 }` без `reactionMs` → `ok: true` (существующий тест на строке ~120 переписать на этот случай).
- [ ] **Step 2: Run** `npx vitest run server/test/roomCore.test.ts` — FAIL.
- [ ] **Step 3: Implement** по Interfaces. Секретность: `rtts`/`probes` живут только в `ConnectionData`, в проекции не попадают.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — PASS (клиент упадёт на типах `clock:ping`/`player:vote` — допустимо только до Task 3; если typecheck клиента красный, Task 3 идёт сразу следом, коммит этой задачи — без typecheck клиента, отметить в сообщении коммита).
- [ ] **Step 5: Commit** `feat(timing): пинг до телефона и голос с reactionMs`

---

### Task 3: Реакция на телефоне

**Files:**
- Create: `client/src/net/reaction.ts`
- Modify: `client/src/net/socket.ts` (`ping()`/`syncClock()`, ~строки 393–426)
- Modify: `client/src/routes/Play.tsx` (`Round`, `vote`, ~строки 110–140)
- Test: `client/src/net/reaction.test.ts`

**Interfaces:**
- Consumes: протокол из Task 2.
- Produces:
  - `export class ReactionClock { set(lit: boolean, now: number): void; read(now: number): number | null; reset(): void }` — копит только время, пока `lit`; `read` → `null`, если кнопки ни разу не горели с последнего `reset`; иначе накопленные мс (округлённые, ≥ 0).
  - `export function useVoteReaction(lit: boolean, roundKey: number): () => number | null` — `ReactionClock` в `useRef`, `set` в `useEffect` (после отрисовки, как в Свояке), `reset` при смене `roundKey`; время — `performance.now()`.
  - `ping()` читает `{ t, probe }` и сразу шлёт `socket.emit('clock:probe', { probe })`; смещение часов по-прежнему из `t`. `clock:probe` — в `FIRE_AND_FORGET`.
  - `Play.tsx`: `lit = round.voteOpen && round.pausedRemaining === null && !voted && !round.result`; `call('player:vote', { code, token, targetId, reactionMs: reaction() })`; `clientAt` убрать.

- [ ] **Step 1: Write the failing tests** (`reaction.test.ts`)

```ts
it('копит только время, пока кнопки горят', () => {
  const c = new ReactionClock();
  c.set(true, 1000); c.set(false, 1600); c.set(true, 9000);
  expect(c.read(9400)).toBe(1000);
});
it('null, если кнопки не горели', () => {
  expect(new ReactionClock().read(5000)).toBeNull();
});
it('reset начинает раунд заново', () => {
  const c = new ReactionClock();
  c.set(true, 0); c.reset();
  expect(c.read(500)).toBeNull();
});
```

- [ ] **Step 2: Run** `npx vitest run client/src/net/reaction.test.ts` — FAIL.
- [ ] **Step 3: Implement** по Interfaces.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — PASS. Ручная проверка: `npm run dev:mock` (нужен `npm run demo:data` один раз), ведущий + «Добавить тестовых игроков» + свой телефон в `localhost:5173/join`, проголосовать — очки начисляются, в Network WebSocket видно `reactionMs`.
- [ ] **Step 5: Commit** `feat(timing): телефон меряет реакцию от загоревшихся кнопок`

---

### Task 4: Профиль из скрапера до облака

**Files:**
- Modify: `scraper/repost/browser.py` (после `classify_profile_html`, ~строка 183), `scraper/tests/test_parse.py` (или новый `scraper/tests/test_profile_line.py`)
- Modify: `server/src/scraper.ts` (`ScrapeResult`, `RepostSource`, `PythonSource`, `ScrapeService.get`)
- Modify: `server/src/mockSource.ts`, `server/src/agent.ts` (`run`)
- Modify: `shared/src/index.ts` (`ScrapeProfile`, `AgentMessage`)
- Modify: `server/src/worker/AgentObject.ts` (`webSocketMessage`), `server/src/worker/RoomObject.ts` (новый метод `scrapeProfile`)
- Test: `server/test/scraper.test.ts` (новый)

**Interfaces:**
- Produces:
  - Python: `def profile_line(user: UserInfo) -> str` в `browser.py` → `'PROFILE ' + json.dumps(user.to_dict(), ensure_ascii=False)`; печатается в stderr (`print(..., file=sys.stderr, flush=True)`) сразу, как `profile.user` известен, до сбора вкладок, и для `private` тоже.
  - `shared`: `export interface ScrapeProfile { nickname: string; avatar: string }`; `AgentMessage` получает `{ e: 'profile'; d: { jobId: string; profile: ScrapeProfile } }`, а `result.d` — необязательное `profile?: ScrapeProfile`.
  - `scraper.ts`: `export function parseProfileLine(line: string): ScrapeProfile | null` (строка начинается с `PROFILE `, JSON с `nickname`/`avatar` строками, иначе `null`); `ScrapeResult.profile?: ScrapeProfile` (из `json.user` итогового JSON); `RepostSource.getReposts(nick, opts: { headful: boolean; onProfile?: (p: ScrapeProfile) => void })`; `ScrapeService.get(nick, { …, onProfile })` — при попадании в кэш зовёт `onProfile(hit.profile)`, если он есть.
  - `MockSource`: через 500 мс зовёт `onProfile({ nickname: <ник с заглавной>, avatar: '' })`, кроме ников `missing…` — для них новый случай `{ status: 'not_found' }` (добавить в комментарий файла и в README список особых ников).
  - `agent.ts`: `onProfile` → `send({ e: 'profile', d: { jobId, profile } })`; в `result` кладёт `res.profile`.
  - `AgentObject`: `profile` → `room.scrapeProfile(job.playerId, job.nick, msg.d.profile)`; задание из очереди не удаляет. `result` передаёт `profile` дальше в `outcome`.
  - `RoomObject.scrapeProfile(playerId, nick, profile)` → `this.core.scrapeProfile(...)` (метод ядра — Task 5; в этой задаче заглушка в `RoomCore`, которая ничего не делает, чтобы собиралось).

- [ ] **Step 1: Write the failing tests**
  - pytest: `profile_line(UserInfo("anya", "Аня", "https://x/a.jpg"))` начинается с `PROFILE ` и после префикса парсится в `{"uniqueId": "anya", "nickname": "Аня", "avatar": "https://x/a.jpg"}`.
  - vitest `server/test/scraper.test.ts`: `parseProfileLine('PROFILE {"uniqueId":"a","nickname":"Аня","avatar":"u"}')` → `{ nickname: 'Аня', avatar: 'u' }`; `parseProfileLine('[scraper] профиль: ok')` → `null`; `parseProfileLine('PROFILE {битый')` → `null`.
  - vitest: `ScrapeService` с источником-заглушкой, который зовёт `onProfile` и возвращает `profile`, — второй вызов `get` (из кэша, `cacheDir` во временной папке `os.tmpdir()`) тоже зовёт `onProfile` с тем же профилем.
- [ ] **Step 2: Run** `(cd scraper && uv run pytest)` и `npx vitest run server/test/scraper.test.ts` — FAIL.
- [ ] **Step 3: Implement** по Interfaces. `PythonSource`: в обработчике stderr каждую строку сначала через `parseProfileLine`; профиль-строку не логировать как обычную.
- [ ] **Step 4: Run** `(cd scraper && uv run pytest) && npm test && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(profile): скрапер сообщает профиль сразу, агент передаёт его комнате`

---

### Task 5: Профиль и подтверждение в комнате

**Files:**
- Modify: `server/src/engine.ts` (`Player`: `profile`, `confirmed`; `upgradeRoom` проставляет `profile ??= null`, `confirmed ??= true` для старых игроков)
- Modify: `server/src/room/RoomCore.ts` (`join`, `scrapeProfile`, `scrapeDone`, `dispatch`)
- Modify: `server/src/projections.ts`, `shared/src/index.ts` (`PublicPlayer`, `PlayerView.me`, `ClientToServer`)
- Test: `server/test/roomCore.test.ts`, существующие тесты секретности в `server/test/engine.test.ts`

**Interfaces:**
- Consumes: `ScrapeProfile` (Task 4).
- Produces:
  - `Player.profile: ScrapeProfile | null`, `Player.confirmed: boolean`.
  - `RoomCore.join(name, rawNick, confirmed = false)`; `player:join` принимает необязательное `confirmed: boolean` и передаёт его.
  - `RoomCore.scrapeProfile(playerId, nick, profile)` — через `updatePlayer` (ник должен совпасть), только в лобби.
  - `scrapeDone`: если `outcome.profile` есть — пишет `p.profile`; статус `not_found` — `p.profile = null`.
  - `player:confirm { code, token }` → `confirmed = true`. `player:changeNick { code, token, nick }` → только лобби (`GameError('Ник меняется только в лобби')`), пустой ник — `GameError('Введите TikTok-ник')`; `nick = normalizeNick`, `profile = null`, `confirmed = false`, `posts = []`, `scrape(id, true, false)`; `rg:profile` на клиенте обновит Task 6.
  - Проекции: `PublicPlayer` + `avatar: string | null`, `confirmed: boolean` (ведущий и доска); `PlayerView.me` + `profile: ScrapeProfile | null`, `confirmed: boolean`; `PlayerView.others` — без изменений (без аватаров).
  - `ScrapeOutcome` (RoomCore) получает `profile?: ScrapeProfile`.

- [ ] **Step 1: Write the failing tests** (`roomCore.test.ts`)
  - после `join` и `core.scrapeProfile(id, 'anya', { nickname: 'Аня', avatar: 'u' })` у игрока `view().me.profile` равен этому профилю, `confirmed === false`; у ведущего `players[0].avatar === 'u'`, `confirmed === false`.
  - `player:confirm` → `me.confirmed === true`.
  - `player:changeNick { nick: '@Boris' }` → `me.nick === 'boris'`, `profile === null`, `confirmed === false`, в `scrapes` новое задание `{ nick: 'boris', fresh: true }`.
  - поздний профиль: после `changeNick` на `boris` вызов `core.scrapeProfile(id, 'anya', …)` не меняет `profile` (остаётся `null`).
  - `player:join` с `confirmed: true` → `me.confirmed === true`.
  - `changeNick` после старта → `{ ok: false, error: 'Ник меняется только в лобби' }`.
  - секретность: `playerView` другого игрока не содержит строки `'u'` (аватар) нигде в `JSON.stringify(view)`.
  - старт с неподтверждённым игроком разрешён (`canStart === true` при прочих равных).
- [ ] **Step 2: Run** `npx vitest run server/test` — FAIL.
- [ ] **Step 3: Implement** по Interfaces.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(profile): карточка «Это вы?» на сервере — профиль, подтверждение, смена ника`

---

### Task 6: Вход и карточка «Это вы?» на телефоне

**Files:**
- Create: `client/src/ui/ProfileCard.tsx`
- Modify: `client/src/routes/Join.tsx`, `client/src/routes/Play.tsx` (блок лобби, ~строки 85–108), `client/src/ui/kit.tsx` (аватар с запасными инициалами, если такого ещё нет)

**Interfaces:**
- Consumes: `PlayerView.me.profile/confirmed`, события `player:confirm`, `player:changeNick`, `player:join { confirmed }` (Task 5).
- Produces:
  - `rg:profile` в `localStorage`: `{ name: string; nick: string; avatar?: string; confirmed?: boolean }` (старые записи без новых полей читаются как неподтверждённые).
  - `export function Avatar({ src, name, size }: { src: string | null | undefined; name: string; size: number })` в `kit.tsx` — `<img>` с `onError` → круг с инициалами; используется и в Task 7.
  - `ProfileCard({ view, session })` — состояния: «Ищем ваш профиль… @ник» (`profile === null` и статус `queued`/`running`); «Такого ника нет в TikTok» + поле ника (статус `not_found`); аватар, имя из TikTok, `@ник`, кнопки «Да, это я» / «Нет, исправить» (`profile` есть, `!confirmed`); «Нет, исправить» → поле ника и «Готово» → `player:changeNick`. После `confirmed` карточка не показывается, а `rg:profile` обновляется `{ …, avatar, confirmed: true }`.
  - `Join.tsx`: если есть код (`?code=` или введён) и `rg:profile.confirmed` — экран «Войти как ‹Avatar› Имя @ник» одной кнопкой (`player:join` с `confirmed: true`) и ссылка «Другой аккаунт» (показывает обычную форму). Иначе прежняя форма.

- [ ] **Step 1: Implement** по Interfaces. Тексты — из спеки, раздел «3. Карточка».
- [ ] **Step 2: Run** `npm run typecheck && npm test` — PASS.
- [ ] **Step 3: Проверить вживую** на заглушке (`npm run dev:mock`), браузерный тест на узком окне (390×844): вход → карточка «Ищем…» → через ~0.5 с аватар-инициалы и имя → «Нет, исправить» на ник `missingxyz` → «Такого ника нет в TikTok» → исправить на `anya` → «Да, это я» → обычное лобби. Перезайти по `/join?code=…` → «Войти как Anya» одной кнопкой → сразу `/play`. Скриншоты сохранить в scratchpad.
- [ ] **Step 4: Commit** `feat(profile): вход одним тапом и карточка «Это вы?» на телефоне`

---

### Task 7: Экран ведущего через frontend-design

**Files:**
- Modify: `client/src/routes/Host.tsx`, `client/src/ui/kit.tsx`, `client/src/index.css` (при необходимости разнести `Host.tsx` на `client/src/host/*.tsx` — на усмотрение скилла)

**Interfaces:**
- Consumes: `HostView` (с `players[].avatar`, `players[].confirmed` из Task 5), `Avatar` из Task 6.
- Produces: тот же набор действий ведущего (`HostAction`), те же клавиши (Пробел, P, S, R). В лобби у каждого игрока аватар и метка «не подтвердил», если `!confirmed`.

- [ ] **Step 1: Invoke** `frontend-design:frontend-design` с задачей: экран ведущего Repostless (лобби: игроки, настройки, QR/ссылка, «Начать»; идущая игра: раунд, кто проголосовал, управление и клавиши; подиум). Бренд — Global Constraints и раздел «4. Экран ведущего» спеки. Поведение не менять.
- [ ] **Step 2: Implement** по итогам скилла.
- [ ] **Step 3: Run** `npm run typecheck && npm test` — PASS.
- [ ] **Step 4: Проверить вживую** на заглушке (1440×900): лобби с ботами, раунд, раскрытие, подиум; скриншоты в scratchpad.
- [ ] **Step 5: Commit** `feat(host): новый экран ведущего`

---

### Task 8: Меню и ввод кода на доске

**Files:**
- Create: `client/src/routes/Landing.tsx`
- Modify: `client/src/main.tsx` (убрать `Home`, маршрут `/` → `Landing`), `client/src/routes/Board.tsx` (ветка `if (!code)`, строка 25)

**Interfaces:**
- Consumes: визуальный язык из Task 7.
- Produces:
  - `Landing`: шапка (LogoMark, «Repostless», подзаголовок одной строкой) и столбик из четырёх карточек: «Я ведущий» → `/host` («создать комнату и вести игру»), «Я играю» → `/join` («войти по коду комнаты»), «Общий экран» → `/board` («лента для телевизора»), «Как играть» — раскрывается на месте (`<details>`), 3–4 строки правил: на экране репост или лайк одного из вас; угадайте с телефона чей; быстрый верный ответ — больше очков; владелец блефует и получает очки за каждого обманутого.
  - `Board` без кода: поле «Код комнаты» (4 буквы, `isRoomCode` из `@repostless/shared`) и кнопка «Открыть» → `navigate('/board?code=XXXX')`.

- [ ] **Step 1: Implement** по Interfaces.
- [ ] **Step 2: Run** `npm run typecheck && npm test` — PASS.
- [ ] **Step 3: Проверить вживую**: `/` на 390×844 и 1440×900, переходы по всем карточкам, `/board` → ввод кода существующей комнаты → доска. Скриншоты в scratchpad.
- [ ] **Step 4: Commit** `feat: меню как в Свояке и ввод кода на доске`

---

### Task 9: Документация и общая проверка

**Files:**
- Modify: `README.md` (меню, честное нажатие, карточка «Это вы?», ник `missing…` в списке особых ников заглушки)

- [ ] **Step 1:** обновить README.
- [ ] **Step 2: Run** `npm test && npm run typecheck && (cd scraper && uv run pytest)` — всё PASS.
- [ ] **Step 3:** сквозной прогон на заглушке: меню → «Я ведущий» → комната → телефон по QR-ссылке → карточка → подтверждение → «Добавить тестовых игроков» → партия до подиума.
- [ ] **Step 4: Commit** `docs: меню, честное нажатие и карточка «Это вы?»`
