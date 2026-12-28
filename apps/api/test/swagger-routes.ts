import { swaggerUI } from '@hono/swagger-ui';
import openapi from '@zubatto-quiz/protocol/openapi.json' with { type: 'json' };
import type { Hono } from 'hono';

import { SWAGGER_UI_PATH } from './swagger-path';

/** HTTP API の仕様を Swagger UI で見て、試せるようにする。E2E と開発の入口だけが呼び、本番の入口からは呼ばない */
// 本体は外部の CDN から読む。知らないうちに変わらないよう、version を固定する（Dependabot は上げないので、手で上げる）。
// 仕様は、コミットした openapi.json をそのまま返す。zod から作り直すと、書き出し忘れに気付けない。
// /api/* の応答には _headers の CSP が付かないので、CDN とインラインのスクリプトも動く
export function addSwaggerRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get(
    SWAGGER_UI_PATH,
    swaggerUI({ url: `${SWAGGER_UI_PATH}/openapi.json`, version: '5.34.1', title: 'ズバクイの HTTP API' }),
  );
  app.get(`${SWAGGER_UI_PATH}/openapi.json`, (c) => c.json(openapi));
}
