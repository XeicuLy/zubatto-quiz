import { httpErrorSchema } from './http/errors.ts';
import { addHostRequestSchema, hostSchema, listHostsResponseSchema } from './http/hosts.ts';
import { meResponseSchema } from './http/me.ts';
import {
  createQuestionSetResponseSchema,
  listQuestionSetsResponseSchema,
  questionSetDetailSchema,
} from './http/question-sets.ts';
import {
  createRoomRequestSchema,
  createRoomResponseSchema,
  listRoomsResponseSchema,
  MAX_ROOMS_PER_HOST,
} from './http/rooms.ts';
import { toDef } from './json-schema.ts';
import { MAX_QUESTION_SETS_PER_HOST, questionSetSchema } from './question-set.ts';

type Ref = { $ref: string };
type Operation = {
  operationId: string;
  summary: string;
  /** 本文の上限（バイト）。非 GET の操作だけに書き、超えた本文は 413 になる（ADR 0017）。OpenAPI に無い項目なので x- を付ける */
  'x-body-limit-bytes'?: number;
  requestBody?: { required: true; content: { 'application/json': { schema: Ref } } };
  responses: Record<string, Ref | { description: string; content?: { 'application/json': { schema: Ref } } }>;
};
type PathItem = { parameters?: Ref[] } & Partial<Record<'get' | 'post' | 'put' | 'delete', Operation>>;

/**
 * 本文の上限（バイト）。API の Worker の全体の守り（apps/api/src/http/guards.ts の maxBodyBytes）と同じ値にする。
 * 一致は apps/api の test/route-guards.test.ts が、書き出した openapi.json を読んで確かめる
 */
const BODY_LIMIT_BYTES = {
  /** 問題セットの作成・更新・削除。正当な最大（問題50問・各項目が最長）は約140 KB */
  questionSet: 256 * 1024,
  /** ほかの非 GET。画面が送る本文は数百バイトまで */
  other: 4 * 1024,
};

/**
 * HTTP API の仕様を OpenAPI 3.1 にする。schema/openapi.json に置き、Go へ置き換えるときの正本にする（ADR 0001）。
 * Go 側は oapi-codegen などで型を作れる。経路の定義は apps/api/src/routes にあり、状態コードはそれに合わせて書く。
 *
 * OpenAPI 3.1 のスキーマは JSON Schema 2020-12 なので、z.toJSONSchema の出力をそのまま components.schemas に置ける。
 * 要求の本文は受け付ける入力の形（input）、応答は送る形（output）で作る。ws.schema.json と同じ考え方
 */
export function buildOpenApiDocument() {
  const schemas = {
    MeResponse: toDef(meResponseSchema, 'output'),
    Host: toDef(hostSchema, 'output'),
    ListHostsResponse: toDef(listHostsResponseSchema, 'output'),
    AddHostRequest: toDef(addHostRequestSchema, 'input'),
    QuestionSetInput: toDef(questionSetSchema, 'input'),
    QuestionSetDetail: toDef(questionSetDetailSchema, 'output'),
    ListQuestionSetsResponse: toDef(listQuestionSetsResponseSchema, 'output'),
    CreateQuestionSetResponse: toDef(createQuestionSetResponseSchema, 'output'),
    CreateRoomRequest: toDef(createRoomRequestSchema, 'input'),
    CreateRoomResponse: toDef(createRoomResponseSchema, 'output'),
    ListRoomsResponse: toDef(listRoomsResponseSchema, 'output'),
    HttpError: toDef(httpErrorSchema, 'output'),
  };
  const schema = (name: keyof typeof schemas) => ({ $ref: `#/components/schemas/${name}` });
  const jsonBody = (name: keyof typeof schemas) => ({ 'application/json': { schema: schema(name) } });
  const requestBody = (name: keyof typeof schemas) => ({ required: true as const, content: jsonBody(name) });

  const responses = {
    BadRequest: {
      description: '本文が仕様に合わない。JSON として読めないときは、Hono がテキストで返す',
      content: { ...jsonBody('HttpError'), 'text/plain': { schema: { type: 'string' } } },
    },
    Unauthorized: {
      description: 'ログインしていない、またはセッションが切れた',
      content: jsonBody('HttpError'),
    },
    Forbidden: {
      description:
        'Origin が画面と同じオリジンでない（Origin がない要求も含む）。本文の形を問わず、ログインより前にテキストで断る（ADR 0017）。同じオリジンの画面からの要求では起きない',
      content: { 'text/plain': { schema: { type: 'string' } } },
    },
    AdminForbidden: {
      description:
        '管理者でないホストには forbidden の JSON を返す（ADR 0013）。Origin が画面と同じオリジンでないときは、テキストで返す（ADR 0014・0017）',
      content: { ...jsonBody('HttpError'), 'text/plain': { schema: { type: 'string' } } },
    },
    PayloadTooLarge: {
      description:
        '本文が x-body-limit-bytes を超えた。ログインより前に、本文を検査せずテキストで断る（ADR 0017）。Content-Length のない本文も、読みながら数えて止める',
      content: { 'text/plain': { schema: { type: 'string' } } },
    },
    NotFound: {
      description: 'ない、または他人のもの。どちらかは区別しない（S1）',
      content: jsonBody('HttpError'),
    },
    TooManyRequests: {
      description:
        '同じホストの書き込みが、短い時間に多すぎる（too_many_requests、ADR 0017）。経路の処理より前に断るので、何も書き換えない。上限は1分ごとの窓で数えるので、時間をおいてやり直せば通る',
      content: jsonBody('HttpError'),
    },
  };
  const response = (name: keyof typeof responses) => ({ $ref: `#/components/responses/${name}` });

  const paths: Record<string, PathItem> = {
    '/api/me': {
      get: {
        operationId: 'getMe',
        summary: 'ログインしているホストが管理者かを返す（ADR 0013）。画面が管理者向けのリンクを出すかを決めるのに使う',
        responses: {
          '200': { description: '自分のこと', content: jsonBody('MeResponse') },
          '401': response('Unauthorized'),
        },
      },
    },
    '/api/admin/hosts': {
      get: {
        operationId: 'listHosts',
        summary: '許可リストのホストを、足した順に返す（ADR 0013）。管理者だけが使える',
        responses: {
          '200': { description: '一覧', content: jsonBody('ListHostsResponse') },
          '401': response('Unauthorized'),
          '403': response('AdminForbidden'),
        },
      },
      post: {
        operationId: 'addHost',
        summary:
          'GitHub の名前でホストを足す（ADR 0013）。サーバーが api.github.com で数値の ID に変えて許可リストに入れ、名前は note にメモとして入れる',
        requestBody: requestBody('AddHostRequest'),
        'x-body-limit-bytes': BODY_LIMIT_BYTES.other,
        responses: {
          '201': { description: '足した', content: jsonBody('Host') },
          '400': response('BadRequest'),
          '401': response('Unauthorized'),
          '403': response('AdminForbidden'),
          '404': {
            description: 'GitHub にその名前の User がない（Organization も含む）',
            content: jsonBody('HttpError'),
          },
          '409': { description: 'すでに許可リストにいる（already_exists）', content: jsonBody('HttpError') },
          '502': {
            description:
              'GitHub が答えなかった（github_unavailable）。上限や不調のときに起きるので、時間をおいて入れ直す',
            content: jsonBody('HttpError'),
          },
          '413': response('PayloadTooLarge'),
          '429': response('TooManyRequests'),
        },
      },
    },
    '/api/admin/hosts/{githubUserId}': {
      parameters: [{ $ref: '#/components/parameters/GithubUserId' }],
      delete: {
        operationId: 'removeHost',
        summary: 'ホストを許可リストから外し、その人のセッションも一緒に消す（ADR 0013）。管理者の行は外せない',
        'x-body-limit-bytes': BODY_LIMIT_BYTES.other,
        responses: {
          '204': { description: '外した' },
          '401': response('Unauthorized'),
          '403': response('AdminForbidden'),
          '404': { description: '許可リストにない', content: jsonBody('HttpError') },
          '409': { description: '管理者のホストは外せない（admin_host）', content: jsonBody('HttpError') },
          '413': response('PayloadTooLarge'),
          '429': response('TooManyRequests'),
        },
      },
    },
    '/api/question-sets': {
      get: {
        operationId: 'listQuestionSets',
        summary: '自分の問題セットの一覧を、更新の新しい順に返す',
        responses: {
          '200': { description: '一覧', content: jsonBody('ListQuestionSetsResponse') },
          '401': response('Unauthorized'),
        },
      },
      post: {
        operationId: 'createQuestionSet',
        summary: `問題セットを作る（F4）。1人のホストが持てるのは ${MAX_QUESTION_SETS_PER_HOST} 個まで`,
        requestBody: requestBody('QuestionSetInput'),
        'x-body-limit-bytes': BODY_LIMIT_BYTES.questionSet,
        responses: {
          '201': { description: '作った', content: jsonBody('CreateQuestionSetResponse') },
          '400': response('BadRequest'),
          '401': response('Unauthorized'),
          '403': response('Forbidden'),
          '409': {
            description: `すでに ${MAX_QUESTION_SETS_PER_HOST} 個持っている（limit_reached）。同時に作っても上限を超えない。消せばまた作れる`,
            content: jsonBody('HttpError'),
          },
          '413': response('PayloadTooLarge'),
          '429': response('TooManyRequests'),
        },
      },
    },
    '/api/question-sets/{id}': {
      parameters: [{ $ref: '#/components/parameters/QuestionSetId' }],
      get: {
        operationId: 'getQuestionSet',
        summary: '正解を含む問題セットの全体を返す。ホストの編集画面だけが使う（S2）',
        responses: {
          '200': { description: '問題セット', content: jsonBody('QuestionSetDetail') },
          '401': response('Unauthorized'),
          '404': response('NotFound'),
        },
      },
      put: {
        operationId: 'updateQuestionSet',
        summary: '問題セットを丸ごと置き換える（F7）',
        requestBody: requestBody('QuestionSetInput'),
        'x-body-limit-bytes': BODY_LIMIT_BYTES.questionSet,
        responses: {
          '204': { description: '置き換えた' },
          '400': response('BadRequest'),
          '401': response('Unauthorized'),
          '403': response('Forbidden'),
          '404': response('NotFound'),
          '413': response('PayloadTooLarge'),
          '429': response('TooManyRequests'),
        },
      },
      delete: {
        operationId: 'deleteQuestionSet',
        summary: '問題セットを消す',
        'x-body-limit-bytes': BODY_LIMIT_BYTES.questionSet,
        responses: {
          '204': { description: '消した' },
          '401': response('Unauthorized'),
          '403': response('Forbidden'),
          '404': response('NotFound'),
          '413': response('PayloadTooLarge'),
          '429': response('TooManyRequests'),
        },
      },
    },
    '/api/rooms': {
      get: {
        operationId: 'listRooms',
        summary: `自分の部屋のうち、終わっていないものを作った新しい順に ${MAX_ROOMS_PER_HOST} 部屋まで返す（ADR 0018）。部屋の状態は、部屋ごとに今の値を尋ねて入れる`,
        responses: {
          '200': { description: '開いている部屋', content: jsonBody('ListRoomsResponse') },
          '401': response('Unauthorized'),
        },
      },
      post: {
        operationId: 'createRoom',
        summary: `自分の問題セットから部屋を作る（F1・ADR 0002）。セットは作ったときの中身が部屋に写る。1人のホストが同時に持てるのは ${MAX_ROOMS_PER_HOST} 部屋まで`,
        requestBody: requestBody('CreateRoomRequest'),
        'x-body-limit-bytes': BODY_LIMIT_BYTES.other,
        responses: {
          '201': { description: '作った', content: jsonBody('CreateRoomResponse') },
          '400': response('BadRequest'),
          '401': response('Unauthorized'),
          '403': response('Forbidden'),
          '404': response('NotFound'),
          '409': {
            description: `終わっていない部屋を、すでに ${MAX_ROOMS_PER_HOST} 部屋持っている（limit_reached）。同時に作っても上限を超えない。どれかを終えればまた作れる`,
            content: jsonBody('HttpError'),
          },
          '413': response('PayloadTooLarge'),
          '429': response('TooManyRequests'),
        },
      },
    },
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'ズバクイの HTTP API',
      version: '1.0.0',
      description: [
        'ホストだけが使う HTTP API（S1）。/api/admin/ の下は、ホストのうち管理者だけが使える（ADR 0013）。部屋の進行は WebSocket で、その仕様は ws.schema.json にある。',
        '',
        'JSON Schema に出ない条件は、packages/protocol の zod のコードも合わせて読む。',
        '- 文字列は前後の空白を取り除いてから長さを数え、取り除いた値を保存する',
        '- 正解の番号は選択肢の数より小さい（Question の description にも書く）',
        '- 選択肢のコメントは、あるなら選択肢と同じ数（Question の description にも書く）。全部が空文字のコメントは保存せず、読み出すと欄ごと省く',
        '',
        'すべての経路の前に、次の守りを置く（ADR 0017）。',
        '- すべての応答に X-Content-Type-Options: nosniff と Cache-Control: no-store を付ける（WebSocket の握手の 101 は除く）',
        '- GET・HEAD でない要求は、Origin が画面と同じオリジンでなければ 403（テキスト）で断る。Origin のない要求も断る',
        '- 本文が操作の x-body-limit-bytes を超えたら 413（テキスト）で断る',
        '',
        '要求の数も絞る（ADR 0017）。上限の値は約束に含めない。',
        '- GET・HEAD でない操作は、ログインのあと、同じホストの書き込みが短い時間に多すぎれば 429（too_many_requests）で断る',
        '- 部屋の WebSocket の入口は、同じ IP からの接続が多すぎれば、受け入れてから connection_limit（4503）で閉じる（ws.schema.json）',
      ].join('\n'),
    },
    // 画面の Worker が /api/* を API の Worker へ渡すので、画面と同じオリジンで呼ぶ（ADR 0006）
    servers: [{ url: '/', description: '画面と同じオリジン' }],
    security: [{ hostSession: [] }],
    paths,
    components: {
      securitySchemes: {
        hostSession: {
          type: 'apiKey',
          in: 'cookie',
          name: '__Secure-better-auth.session_token',
          description:
            'GitHub でログインしたホストのセッションの Cookie（ADR 0003）。http の手元では __Secure- が付かない',
        },
      },
      parameters: {
        GithubUserId: {
          name: 'githubUserId',
          in: 'path',
          required: true,
          description:
            '許可リストの GitHub のユーザー ID（数の文字列）。一覧の githubUserId をそのまま使う。数字だけでない値は、許可リストにない ID と同じく 404 になる',
          schema: { type: 'string', pattern: '^[0-9]+$' },
        },
        QuestionSetId: {
          name: 'id',
          in: 'path',
          required: true,
          description: '問題セットの ID（UUID）。UUID の形でない値も、他人のセットの ID と同じく 404 になる',
          schema: { type: 'string' },
        },
      },
      schemas,
      responses,
    },
  };
}
