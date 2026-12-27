import { QueryObserver, type QueryClient, type QueryKey, type QueryObserverOptions } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { capabilitiesOptions } from '@/features/ai/services/queries/capabilities';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { projectQueryKey, type QueryIdentity } from '@/shared/server-data/keys';
import { createServerQueryClient } from '@/shared/server-data/query-client';
import { createEventInvalidation } from '../connections/event-invalidation';

const service = vi.hoisted(() => ({ discoverProviderCapabilities: vi.fn() }));
vi.mock('@/features/ai/services/capabilities-service', () => service);
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('expo/fetch', () => ({}));
vi.mock('expo-crypto', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-file-system', () => ({}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

const identity: QueryIdentity = { connectionId: 'connection', connectionScope: 'scope', authRevision: 1 };
const client = (directory = '/repo') => ({ __opencode: { contract: 'v2' as const, directory } }) as ScopedOpencodeClient;

function catalogue(...models: string[]) {
  return {
    providers: [],
    connected: [],
    providerAuthMethodsById: {},
    models: models.map((model) => ({ id: `provider/${model}`, providerID: 'provider', modelID: model })),
  };
}

function event(type: string, directory: string) {
  return { type, location: { directory }, data: {} } as never;
}

async function flushPromises(turns = 20) {
  for (let index = 0; index < turns; index += 1) await Promise.resolve();
}

function mountCapabilities(directory = '/repo', targetIdentity = identity) {
  const cache = createServerQueryClient();
  const invalidation = createEventInvalidation(cache);
  const options = capabilitiesOptions(targetIdentity, client(directory));
  const observer = new QueryObserver(cache, options);
  const stop = observer.subscribe(() => {});
  onTestFinished(() => {
    stop();
    invalidation.reset();
    cache.clear();
  });
  return { cache, invalidation, options, observer, stop };
}

function observe<
  TQueryFnData,
  TError = Error,
  TData = TQueryFnData,
  TQueryData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(cache: QueryClient, options: QueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey>) {
  const observer = new QueryObserver(cache, options);
  const stop = observer.subscribe(() => {});
  onTestFinished(stop);
  return observer;
}

beforeEach(() => {
  vi.useFakeTimers();
  service.discoverProviderCapabilities.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('capabilities event invalidation', () => {
  it('refreshes after a model update overtakes an empty initial discovery request', async () => {
    const first = Promise.withResolvers<ReturnType<typeof catalogue>>();
    const second = Promise.withResolvers<ReturnType<typeof catalogue>>();
    service.discoverProviderCapabilities
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { invalidation, observer } = mountCapabilities();
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);

    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);

    first.resolve(catalogue());
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data?.models).toEqual([]);

    second.resolve(catalogue('discovered'));
    await flushPromises();
    expect(observer.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider/discovered']);
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);
  });

  it('coalesces multiple updates during discovery into one trailing request', async () => {
    const first = Promise.withResolvers<ReturnType<typeof catalogue>>();
    const second = Promise.withResolvers<ReturnType<typeof catalogue>>();
    service.discoverProviderCapabilities
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { invalidation, observer } = mountCapabilities();
    await flushPromises();

    invalidation.receive(event('model.updated', '/repo'), identity);
    invalidation.receive(event('provider.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    invalidation.receive(event('model.updated', '/repo'), identity);
    invalidation.receive(event('provider.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);

    first.resolve(catalogue('outdated'));
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);
    second.resolve(catalogue('discovered'));
    await flushPromises();
    expect(observer.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider/discovered']);
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);
  });

  it('schedules another serial refresh when an update arrives during the trailing request', async () => {
    const first = Promise.withResolvers<ReturnType<typeof catalogue>>();
    const second = Promise.withResolvers<ReturnType<typeof catalogue>>();
    const third = Promise.withResolvers<ReturnType<typeof catalogue>>();
    service.discoverProviderCapabilities
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    const { invalidation, observer } = mountCapabilities();
    await flushPromises();

    invalidation.receive(event('provider.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    first.resolve(catalogue('outdated'));
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);

    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);

    second.resolve(catalogue('intermediate'));
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(3);
    third.resolve(catalogue('discovered'));
    await flushPromises();
    expect(observer.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider/discovered']);
  });

  it('does not restart discovery after a query is cancelled and removed with its observer attached', async () => {
    const first = Promise.withResolvers<ReturnType<typeof catalogue>>();
    const second = Promise.withResolvers<ReturnType<typeof catalogue>>();
    service.discoverProviderCapabilities
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { cache, invalidation, options, observer } = mountCapabilities();
    await flushPromises();
    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    const query = cache.getQueryCache().find({ queryKey: options.queryKey, exact: true });
    expect(query?.getObserversCount()).toBe(1);

    const cancelled = cache.cancelQueries({ queryKey: options.queryKey, exact: true });
    cache.removeQueries({ queryKey: options.queryKey, exact: true });
    await cancelled;
    expect(cache.getQueryCache().get(query!.queryHash)).toBeUndefined();
    expect(observer.getCurrentQuery()).toBe(query);
    expect(query?.getObserversCount()).toBe(1);

    first.resolve(catalogue());
    second.resolve(catalogue());
    await flushPromises();
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);
  });

  it('keeps a pending refresh after the initial discovery request fails', async () => {
    const first = Promise.withResolvers<ReturnType<typeof catalogue>>();
    const second = Promise.withResolvers<ReturnType<typeof catalogue>>();
    service.discoverProviderCapabilities
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { invalidation, observer } = mountCapabilities();
    await flushPromises();

    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    first.reject(new Error('offline'));
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);

    second.resolve(catalogue('discovered'));
    await flushPromises();
    expect(observer.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider/discovered']);
  });

  it('only refreshes the project named by the event', async () => {
    const requested: string[] = [];
    service.discoverProviderCapabilities.mockImplementation(async (readClient: ScopedOpencodeClient) => {
      const directory = readClient.__opencode.directory ?? '';
      requested.push(directory);
      return catalogue(directory);
    });
    const cache = createServerQueryClient();
    const invalidation = createEventInvalidation(cache);
    const options = (directory: string) => capabilitiesOptions(identity, client(directory));
    const first = observe(cache, options('/repo'));
    const second = observe(cache, options('/other'));
    onTestFinished(() => { invalidation.reset(); cache.clear(); });
    await flushPromises();
    expect(requested.sort()).toEqual(['/other', '/repo']);
    requested.length = 0;

    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(requested).toEqual(['/repo']);
    expect(cache.getQueryState(options('/repo').queryKey)?.isInvalidated).toBe(false);
    expect(cache.getQueryState(options('/other').queryKey)?.isInvalidated).toBe(false);
    expect(first.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider//repo']);
    expect(second.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider//other']);
  });

  it('ignores obsolete connections and clears pending invalidations on reset', async () => {
    service.discoverProviderCapabilities.mockResolvedValueOnce(catalogue('initial'));
    const { cache, invalidation, options, observer } = mountCapabilities();
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);

    invalidation.receive(event('model.updated', '/repo'), { ...identity, connectionId: 'obsolete' });
    invalidation.receive(event('model.updated', '/repo'), { ...identity, authRevision: identity.authRevision + 1 });
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);
    expect(cache.getQueryState(options.queryKey)?.isInvalidated).toBe(false);

    invalidation.receive(event('model.updated', '/repo'), identity);
    invalidation.reset();
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);

    const heldRefresh = Promise.withResolvers<ReturnType<typeof catalogue>>();
    service.discoverProviderCapabilities.mockReturnValueOnce(heldRefresh.promise);
    const refresh = observer.refetch({ cancelRefetch: false });
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);
    invalidation.receive(event('provider.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    invalidation.reset();
    heldRefresh.resolve(catalogue('stale'));
    await refresh;
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);
  });

  it('keeps a current invalidation when an obsolete identity event arrives in the same burst', async () => {
    let reads = 0;
    service.discoverProviderCapabilities.mockImplementation(async () => catalogue(`model-${++reads}`));
    const { invalidation } = mountCapabilities();
    await flushPromises();
    expect(reads).toBe(1);

    invalidation.receive(event('model.updated', '/repo'), identity);
    invalidation.receive(event('model.updated', '/repo'), { ...identity, connectionId: 'obsolete' });
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(reads).toBe(2);
  });

  it('retains an invalidation when a query becomes inactive before its request settles', async () => {
    const first = Promise.withResolvers<ReturnType<typeof catalogue>>();
    const second = Promise.withResolvers<ReturnType<typeof catalogue>>();
    service.discoverProviderCapabilities
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { cache, invalidation, options, stop } = mountCapabilities();
    await flushPromises();

    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    stop();
    first.resolve(catalogue('initial'));
    await flushPromises();
    expect(cache.getQueryState(options.queryKey)?.isInvalidated).toBe(true);
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);

    observe(cache, options);
    await flushPromises();
    second.resolve(catalogue('discovered'));
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);
    expect(cache.getQueryData(options.queryKey)).toMatchObject({ models: [{ id: 'provider/discovered' }] });
  });

  it('preserves ordinary coalesced invalidation and inactive query behavior', async () => {
    let reads = 0;
    service.discoverProviderCapabilities.mockImplementation(async () => {
      reads += 1;
      return catalogue(`model-${reads}`);
    });
    const { cache, invalidation, options, observer, stop: stopInitial } = mountCapabilities();
    await flushPromises();
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider/model-1']);

    invalidation.receive(event('model.updated', '/repo'), identity);
    invalidation.receive(event('provider.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(200);
    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(249);
    await flushPromises();
    expect(reads).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await flushPromises();
    expect(reads).toBe(2);
    expect(observer.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider/model-2']);
    expect(cache.getQueryState(options.queryKey)?.isInvalidated).toBe(false);

    stopInitial();
    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(reads).toBe(2);
    expect(cache.getQueryState(options.queryKey)?.isInvalidated).toBe(true);

    const resumed = observe(cache, options);
    await flushPromises();
    expect(reads).toBe(3);
    expect(resumed.getCurrentResult().data?.models.map((model) => model.id)).toEqual(['provider/model-3']);
  });

  it('keeps unrelated resource invalidation unchanged', async () => {
    service.discoverProviderCapabilities.mockResolvedValue(catalogue('initial'));
    const { cache, invalidation } = mountCapabilities();
    const readConfiguration = vi.fn(async () => ({ config: {} }));
    observe(cache, { queryKey: projectQueryKey(identity, client(), 'configuration'), queryFn: readConfiguration });
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(1);
    expect(readConfiguration).toHaveBeenCalledTimes(1);

    invalidation.receive(event('model.updated', '/repo'), identity);
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(service.discoverProviderCapabilities).toHaveBeenCalledTimes(2);
    expect(readConfiguration).toHaveBeenCalledTimes(2);
  });
});
