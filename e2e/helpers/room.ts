import { expect, type BrowserContext } from '@playwright/test';
import {
  createQuestionSetResponseSchema,
  createRoomResponseSchema,
  type CreateRoomResponse,
  type QuestionSetInput,
} from '@zubatto-quiz/protocol';

import { postFromScreen } from './api';

/** 問題セットを作り、その部屋を開く。context はホストとしてログインしておく */
export async function createRoom(context: BrowserContext, questionSet: QuestionSetInput): Promise<CreateRoomResponse> {
  const set = await postFromScreen(context, '/api/question-sets', questionSet);
  expect(set.status()).toBe(201);
  const { id } = createQuestionSetResponseSchema.parse(await set.json());
  const created = await postFromScreen(context, '/api/rooms', { questionSetId: id });
  expect(created.status()).toBe(201);
  return createRoomResponseSchema.parse(await created.json());
}
