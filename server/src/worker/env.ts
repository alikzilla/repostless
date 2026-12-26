import type { MediaObject } from './MediaObject.js';
import type { PlayedObject } from './PlayedObject.js';
import type { RoomObject } from './RoomObject.js';

export interface Env {
  ROOM: DurableObjectNamespace<RoomObject>;
  PLAYED: DurableObjectNamespace<PlayedObject>;
  MEDIA: DurableObjectNamespace<MediaObject>;
  ASSETS: Fetcher;
  /** В сборках веток этих ограничений нет. */
  ROOMS_LIMIT?: RateLimit;
  PROFILE_LIMIT?: RateLimit;
  JOIN_LIMIT?: RateLimit;
  UPLOAD_LIMIT?: RateLimit;
}

export const roomOf = (env: Env, code: string): DurableObjectStub<RoomObject> => env.ROOM.get(env.ROOM.idFromName(code));

/** Память сыгранных постов, одна на сайт. Имя `agent` старое: под ним она уже накоплена. */
export const playedOf = (env: Env): DurableObjectStub<PlayedObject> => env.PLAYED.get(env.PLAYED.idFromName('agent'));

/** Картинки и музыка фото-постов: одно хранилище на сайт. */
export const mediaOf = (env: Env): DurableObjectStub<MediaObject> => env.MEDIA.get(env.MEDIA.idFromName('media'));
