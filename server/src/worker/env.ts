import type { AgentObject } from './AgentObject.js';
import type { MediaObject } from './MediaObject.js';
import type { RoomObject } from './RoomObject.js';

export interface Env {
  ROOM: DurableObjectNamespace<RoomObject>;
  AGENT: DurableObjectNamespace<AgentObject>;
  MEDIA: DurableObjectNamespace<MediaObject>;
  ASSETS: Fetcher;
  /**
   * Секрет ноутбука ведущего: с ним агент скрапера подключается к сайту и заливает
   * картинки фото-постов. Без него агент пускается только с этого же компьютера (локально).
   */
  AGENT_TOKEN?: string;
}

export const roomOf = (env: Env, code: string): DurableObjectStub<RoomObject> => env.ROOM.get(env.ROOM.idFromName(code));

/** Ноутбук ведущего один на весь сайт. */
export const agentOf = (env: Env): DurableObjectStub<AgentObject> => env.AGENT.get(env.AGENT.idFromName('agent'));

/** Картинки и музыка фото-постов: одно хранилище на сайт. */
export const mediaOf = (env: Env): DurableObjectStub<MediaObject> => env.MEDIA.get(env.MEDIA.idFromName('media'));
