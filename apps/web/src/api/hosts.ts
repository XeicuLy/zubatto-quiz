import { queryOptions } from '@tanstack/react-query';
import { hostSchema, listHostsResponseSchema, type Host, type HostListItem } from '@zubatto-quiz/protocol';

import { request, retryUnlessClientError } from './request';

// 管理者でないホストには、どれも API が 403 forbidden を返す

/** 許可リストを、足した順（古い順）に返す。読んだ管理者自身の行には isYou が付く */
export async function fetchHosts(): Promise<HostListItem[]> {
  const response = await request('GET', '/api/admin/hosts');
  return listHostsResponseSchema.parse(await response.json()).hosts;
}

// タブに戻ったときの読み直し（TanStack Query の既定）は切らない。別のタブや、別の管理者の変更を出すため
export const hostsQueryOptions = queryOptions({
  queryKey: ['admin-hosts'],
  queryFn: fetchHosts,
  retry: retryUnlessClientError,
});

/**
 * GitHub のログイン名でホストを足し、足した行を返す。送る前に、githubLoginSchema に通しておく。
 * GitHub にいなければ 404、もういれば 409 already_exists、GitHub が答えなければ 502 github_unavailable
 */
export async function addHost(login: string): Promise<Host> {
  const response = await request('POST', '/api/admin/hosts', { login });
  return hostSchema.parse(await response.json());
}

/** ホストを外す。その人のセッションと問題セットも一緒に消える。管理者の行は 409 admin_host で断られる */
export async function removeHost(githubUserId: string): Promise<void> {
  await request('DELETE', `/api/admin/hosts/${encodeURIComponent(githubUserId)}`);
}
