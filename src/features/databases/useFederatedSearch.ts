import { useCallback, useEffect, useRef, useState } from 'react';
import type { FederatedBioToolId, FederatedSearchResponse } from '../../../shared/federatedSearch';
import type { WebApiSpeciesId } from '../../../shared/webApiSpecies';

type Scope = WebApiSpeciesId | 'all';
type SearchState =
  | { phase: 'idle' }
  | { phase: 'loading'; species: Scope; key: string }
  | { phase: 'done'; species: Scope; value: FederatedSearchResponse }
  | { phase: 'error'; species: Scope; message: string };

function searchKey(query: string, tool: FederatedBioToolId, species: Scope) {
  return JSON.stringify([query.trim(), tool, species]);
}

/** The input is a draft. Only the last submitted query may own a result. */
export function useFederatedSearch(species: Scope) {
  const [state, setState] = useState<SearchState>({ phase: 'idle' });
  const current = useRef<{ key: string; controller: AbortController } | null>(null);
  const clear = useCallback(() => {
    current.current?.controller.abort();
    current.current = null;
    setState({ phase: 'idle' });
  }, []);
  useEffect(() => () => current.current?.controller.abort(), []);
  // Species can also be changed in the directory below the search panel.
  useEffect(() => {
    if (state.phase !== 'idle' && state.species !== species) clear();
  }, [species, state, clear]);

  const search = useCallback(async (query: string, tool: FederatedBioToolId, scope: Scope) => {
    query = query.trim();
    if (!query) return clear();
    const key = searchKey(query, tool, scope);
    if (current.current?.key === key) return;
    current.current?.controller.abort();
    const controller = new AbortController();
    const { signal } = controller;
    current.current = { key, controller };
    setState({ phase: 'loading', key, species: scope });
    try {
      const response = await fetch('/api/webapis/federated', {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, tool, ...(scope !== 'all' ? { species: scope } : {}) }),
      });
      const data = await response.json();
      if (signal.aborted) return;
      if (!response.ok || data?.ok === false) throw new Error(data?.error?.message || 'HTTP ' + response.status);
      if (!Array.isArray(data?.hits) || !Array.isArray(data?.sources) || !data?.facets) {
        throw new Error('检索服务未返回完整数据，请重试。');
      }
      setState({ phase: 'done', species: scope, value: { ...data, query, tool, species: scope } });
    } catch (error) {
      if (!signal.aborted) setState({ phase: 'error', species: scope, message: error instanceof Error ? error.message : '请求失败' });
    } finally {
      if (current.current?.controller === controller) current.current = null;
    }
  }, [clear]);
  return {
    search, clear,
    result: state.phase === 'done' && state.species === species ? state.value : null,
    error: state.phase === 'error' && state.species === species ? state.message : '',
    searching: state.phase === 'loading',
    isPending: (query: string, tool: FederatedBioToolId) => state.phase === 'loading' && state.key === searchKey(query, tool, species),
  };
}
