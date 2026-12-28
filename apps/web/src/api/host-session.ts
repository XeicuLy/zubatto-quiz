import { queryOptions } from '@tanstack/react-query';

import { fetchHostSession } from './auth-client';

/** ログインしているホスト。ログアウトでは queryClient.clear() で捨てる */
export const hostSessionQueryOptions = queryOptions({
  queryKey: ['host-session'],
  queryFn: fetchHostSession,
});
