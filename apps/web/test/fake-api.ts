import {
  addHostRequestSchema,
  createRoomRequestSchema,
  MAX_QUESTION_SETS_PER_HOST,
  MAX_ROOMS_PER_HOST,
  questionSetSchema,
  type Host,
  type OpenRoom,
  type QuestionSetDetail,
  type QuestionSetSummary,
} from '@zubatto-quiz/protocol';
import { vi } from 'vitest';

/** 偽の API が受け取った要求。本文は JSON として読んだ値 */
export interface ReceivedRequest {
  method: string;
  path: string;
  body: unknown;
}

interface FakeApiOptions {
  /** ログインしているホストの名前。null ならログインしていない */
  hostName?: string | null;
  /** 一覧にだけ出す問題セット。中身（問題）は持たないので、開くと 404 になる */
  questionSets?: QuestionSetSummary[];
  /** 中身まで持つ問題セット。一覧にも出る */
  questionSetDetails?: QuestionSetDetail[];
  /** ログインしているホストが管理者か（GET /api/me の isAdmin）。管理者でなければ /api/admin/* は 403 forbidden */
  isAdmin?: boolean;
  /** 許可リスト（GET /api/admin/hosts）。足した順に並べる */
  hosts?: Host[];
  /** ログインしているホストの GitHub ID。一覧（GET /api/admin/hosts）で、この行にだけ isYou: true を付ける。なければどの行も自分でない */
  selfGithubUserId?: string;
  /** GitHub にいるユーザー。GitHub のログイン名から数値の ID（文字列）を引く。名前の大文字と小文字は区別しない */
  githubUsers?: Record<string, string>;
  /** GitHub が答えない（POST /api/admin/hosts が 502 github_unavailable を返す） */
  githubUnavailable?: boolean;
  /** 開いている部屋（GET /api/rooms）。作った新しい順に並べる。POST /api/rooms で作ると先頭に増える */
  openRooms?: OpenRoom[];
}

/**
 * 画面のテスト用の、偽の API。グローバルの fetch を差し替えて、Better Auth（/api/auth/*）と
 * 問題セットの HTTP API（/api/question-sets、作成は MAX_QUESTION_SETS_PER_HOST まで）と部屋の作成と一覧（/api/rooms、作成は MAX_ROOMS_PER_HOST まで）、
 * ホスト自身のこと（GET /api/me）と管理者のホストの管理（/api/admin/hosts）に答える。作成と更新の本文は、本物と同じく protocol のスキーマで確かめ、
 * 通らなければ 400 を返す。Better Auth のクライアントも fetch を通るので、
 * 本物のクライアントの要求の形のまま確かめられる。
 *
 * テストの終わりに vi.unstubAllGlobals() で戻す（setup.ts）。
 */
export function stubFakeApi({
  hostName = 'XeicuLy',
  questionSets = [],
  questionSetDetails = [],
  isAdmin = false,
  hosts = [],
  selfGithubUserId,
  githubUsers = {},
  githubUnavailable = false,
  openRooms = [],
}: FakeApiOptions = {}) {
  const state = {
    hostName,
    questionSets: [...questionSetDetails.map((set) => summaryOf(set.id, set)), ...questionSets],
    details: new Map(questionSetDetails.map((set) => [set.id, set])),
    hosts: [...hosts],
    openRooms: [...openRooms],
  };
  const received: ReceivedRequest[] = [];
  const holds: Hold[] = [];
  let offline = false;
  let nextId = 1;
  let nextRoom = 1;

  async function handle(method: string, path: string, body: unknown): Promise<Response> {
    if (path === '/api/auth/get-session') {
      // Better Auth はログインしていないとき、本文 null を 200 で返す
      return Response.json(
        state.hostName === null ? null : { user: { id: 'user-1', name: state.hostName }, session: { id: 'session-1' } },
      );
    }
    if (path === '/api/auth/sign-in/social') {
      return Response.json({ url: 'https://github.com/login/oauth/authorize?state=test', redirect: true });
    }
    if (path === '/api/auth/sign-out') {
      state.hostName = null;
      return Response.json({ success: true });
    }
    if (state.hostName === null) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }
    if (path === '/api/me' && method === 'GET') {
      return Response.json({ isAdmin });
    }
    if (path.startsWith('/api/admin/')) {
      return isAdmin ? handleAdmin(method, path, body) : Response.json({ error: 'forbidden' }, { status: 403 });
    }
    if (path === '/api/question-sets' && method === 'GET') {
      return Response.json({ questionSets: state.questionSets });
    }
    if (path === '/api/question-sets' && method === 'POST') {
      const input = questionSetSchema.safeParse(body);
      if (!input.success) {
        return Response.json({ error: 'invalid_request' }, { status: 400 });
      }
      // 本物と同じく、ホストが持てる数の上限で断る（所見 A6）
      if (state.questionSets.length >= MAX_QUESTION_SETS_PER_HOST) {
        return Response.json({ error: 'limit_reached' }, { status: 409 });
      }
      const id = `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;
      state.details.set(id, { id, ...input.data });
      state.questionSets.unshift(summaryOf(id, input.data));
      return Response.json({ id }, { status: 201 });
    }
    if (path === '/api/rooms' && method === 'GET') {
      return Response.json({ rooms: state.openRooms });
    }
    if (path === '/api/rooms' && method === 'POST') {
      const input = createRoomRequestSchema.safeParse(body);
      if (!input.success) {
        return Response.json({ error: 'invalid_request' }, { status: 400 });
      }
      // 本物と同じく、一覧にない（他人の）セットは 404
      if (!state.questionSets.some((set) => set.id === input.data.questionSetId)) {
        return Response.json({ error: 'not_found' }, { status: 404 });
      }
      // 本物と同じく、ホストが同時に持てる数の上限で断る（所見 A6）
      if (state.openRooms.length >= MAX_ROOMS_PER_HOST) {
        return Response.json({ error: 'limit_reached' }, { status: 409 });
      }
      const roomId = String(nextRoom++).padStart(64, '0');
      // 本物と同じく、作った部屋は待機中で、一覧の先頭に出る
      const set = state.questionSets.find((summary) => summary.id === input.data.questionSetId)!;
      state.openRooms.unshift({
        roomId,
        room: { title: set.title, questionCount: set.questionCount, phase: 'lobby', questionIndex: null },
        participantCount: 0,
        createdAt: new Date().toISOString(),
      });
      return Response.json({ roomId, joinUrl: `http://localhost:3000/r/${roomId}` }, { status: 201 });
    }
    const setId = /^\/api\/question-sets\/([^/]+)$/.exec(path)?.[1];
    const detail = setId === undefined ? undefined : state.details.get(setId);
    if (setId !== undefined && method === 'GET' && detail !== undefined) {
      return Response.json(detail);
    }
    if (setId !== undefined && method === 'PUT' && detail !== undefined) {
      const input = questionSetSchema.safeParse(body);
      if (!input.success) {
        return Response.json({ error: 'invalid_request' }, { status: 400 });
      }
      state.details.set(setId, { id: setId, ...input.data });
      // 一覧は更新の新しい順なので、先頭へ移す
      state.questionSets = [summaryOf(setId, input.data), ...state.questionSets.filter((set) => set.id !== setId)];
      return new Response(null, { status: 204 });
    }
    if (setId !== undefined && method === 'DELETE') {
      const before = state.questionSets.length;
      state.questionSets = state.questionSets.filter((set) => set.id !== setId);
      state.details.delete(setId);
      return state.questionSets.length < before
        ? new Response(null, { status: 204 })
        : Response.json({ error: 'not_found' }, { status: 404 });
    }
    return Response.json({ error: 'not_found' }, { status: 404 });
  }

  /** 本物（apps/api の routes/admin-hosts.ts）と同じ順に確かめる。GitHub に問い合わせる前に、本文の形を確かめる */
  function handleAdmin(method: string, path: string, body: unknown): Response {
    if (path === '/api/admin/hosts' && method === 'GET') {
      return Response.json({
        hosts: state.hosts.map((host) => ({ ...host, isYou: host.githubUserId === selfGithubUserId })),
      });
    }
    if (path === '/api/admin/hosts' && method === 'POST') {
      const input = addHostRequestSchema.safeParse(body);
      if (!input.success) {
        return Response.json({ error: 'invalid_request' }, { status: 400 });
      }
      if (githubUnavailable) {
        return Response.json({ error: 'github_unavailable' }, { status: 502 });
      }
      const login = Object.keys(githubUsers).find((name) => name.toLowerCase() === input.data.login.toLowerCase());
      if (login === undefined) {
        return Response.json({ error: 'not_found' }, { status: 404 });
      }
      const githubUserId = githubUsers[login];
      if (state.hosts.some((host) => host.githubUserId === githubUserId)) {
        return Response.json({ error: 'already_exists' }, { status: 409 });
      }
      // note は、GitHub が返した名前（大文字と小文字は GitHub のもの）
      const added: Host = { githubUserId, note: login, isAdmin: false, createdAt: new Date().toISOString() };
      state.hosts.push(added);
      return Response.json(added, { status: 201 });
    }
    const githubUserId = /^\/api\/admin\/hosts\/([^/]+)$/.exec(path)?.[1];
    if (githubUserId !== undefined && method === 'DELETE') {
      const host = state.hosts.find((row) => row.githubUserId === githubUserId);
      if (host === undefined) {
        return Response.json({ error: 'not_found' }, { status: 404 });
      }
      if (host.isAdmin) {
        return Response.json({ error: 'admin_host' }, { status: 409 });
      }
      state.hosts = state.hosts.filter((row) => row !== host);
      return new Response(null, { status: 204 });
    }
    return Response.json({ error: 'not_found' }, { status: 404 });
  }

  const fakeFetch: typeof fetch = async (input, init) => {
    // ブラウザの fetch は、オフラインだと送らずに TypeError で失敗する。サーバーには届かないので、受け取りにも残さない
    if (offline) {
      throw new TypeError('Failed to fetch');
    }
    const request = new Request(new URL(input instanceof Request ? input.url : input, 'http://localhost:3000'), init);
    const text = await request.text();
    const body: unknown = text === '' ? undefined : JSON.parse(text);
    const path = new URL(request.url).pathname;
    received.push({ method: request.method, path, body });
    const response = await handle(request.method, path, body);
    const hold = holds.find((h) => h.method === request.method && h.path === path);
    if (hold !== undefined) {
      await new Promise<void>((resolve) => hold.waiting.push(resolve));
    }
    return response;
  };
  vi.stubGlobal('fetch', fakeFetch);

  return {
    received,
    /** 受け取った要求のうち、その経路のもの */
    requestsTo: (method: string, path: string) => received.filter((r) => r.method === method && r.path === path),
    /** サーバー側でセッションが切れたことにする */
    expireSession: () => {
      state.hostName = null;
    },
    /**
     * 端末をオフラインにする。fetch は TypeError で失敗し、ブラウザと同じく window に offline を送る。
     * TanStack Query の onlineManager はこの知らせを聞いて、オンラインかどうかを切り替える
     */
    goOffline: () => {
      offline = true;
      window.dispatchEvent(new Event('offline'));
    },
    /** 端末をオンラインに戻す。TanStack Query は、止めていた問い合わせ（networkMode が 'online' のもの）をここで読み直す */
    goOnline: () => {
      offline = false;
      window.dispatchEvent(new Event('online'));
    },
    /**
     * その経路への応答を、返された release を呼ぶまで返さない。押したあとの処理中の画面を確かめるため。
     * サーバー側の処理（受け取りの記録と、状態の書き換え）は先に済ませ、応答だけを止める。release は止めた応答をすべて返し、以後は止めない
     */
    hold: (method: string, path: string) => {
      const hold: Hold = { method, path, waiting: [] };
      holds.push(hold);
      return {
        release: () => {
          holds.splice(holds.indexOf(hold), 1);
          for (const resolve of hold.waiting.splice(0)) {
            resolve();
          }
        },
      };
    },
  };
}

/** hold で止めている経路と、止めている応答の続き */
interface Hold {
  method: string;
  path: string;
  waiting: (() => void)[];
}

function summaryOf(id: string, set: { title: string; questions: unknown[] }): QuestionSetSummary {
  return { id, title: set.title, questionCount: set.questions.length, updatedAt: new Date().toISOString() };
}
