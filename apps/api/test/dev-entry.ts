import { Hono } from 'hono';

import app from '@/index';

import { addSwaggerRoutes } from './swagger-routes';

// vite dev 専用の API の Worker の入口。apps/web の api-worker.ts が、vite dev のときだけ main をこのファイルに替える。
// 本番の app に Swagger UI だけを足す。ログインは本物の GitHub のものを使うので、E2E 用のログインは足さない。
// wrangler.jsonc の env で分けないのは、名前を変えると開発の部屋のデータが見えなくなり、同じ名前だと誤ったデプロイが本番を上書きするため

// wrangler は main の export から DO のクラスを探す
export { RoomDurableObject } from '@/room/room-do';

const dev = new Hono<{ Bindings: Env }>();

addSwaggerRoutes(dev);

dev.route('/', app);

export default dev;
