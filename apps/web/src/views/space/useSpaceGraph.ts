import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BriefingResponse,
  CastResponse,
  GraphResponse,
  ResearchResponse,
  ResearchRun,
  SetProgressRequest,
  SpaceDetail,
  SpaceMode,
  TimelineResponse,
} from '@subtext/shared';
import { ApiRequestError } from '../../api/client';
import { useApi } from '../../api/useApi';
import type { Point } from '../../components/canvas/geometry';
import { errorMessage } from '../../lib/useAction';
import { watchSpace } from './live';

/** Drags are collected this long, so that a few of them make one call. */
const SAVE_AFTER_MS = 700;

interface SpaceData {
  space: SpaceDetail;
  graph: GraphResponse;
  /** Loaded once a view asks for them, and from then on with everything else. */
  timeline?: TimelineResponse;
  briefing?: BriefingResponse;
  cast?: CastResponse;
}

export type Extra = 'timeline' | 'briefing' | 'cast';

interface Position {
  x: number | null;
  y: number | null;
}

function placed(graph: GraphResponse, positions: ReadonlyMap<string, Position>): GraphResponse {
  if (positions.size === 0) return graph;
  return {
    ...graph,
    entities: graph.entities.map((entity) => {
      const to = positions.get(entity.id);
      return to ? { ...entity, positionX: to.x, positionY: to.y } : entity;
    }),
  };
}

const gone = (cause: unknown) => cause instanceof ApiRequestError && cause.status === 404;

/** The one place that loads a space and what is visible in it, saves what the canvas changes and follows the rest. */
export function useSpaceGraph(spaceId: string) {
  const api = useApi();
  const [data, setData] = useState<SpaceData | null>(null);
  const [error, setError] = useState<{ message: string; gone: boolean } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Markers the user chose that the graph on hand was not made for yet. */
  const [choices, setChoices] = useState<Record<string, SetProgressRequest>>({});
  /** The graph on hand may show what the next one must not: it is not to be seen. */
  const [stale, setStale] = useState(false);

  /** The last research of this space. */
  const [research, setResearch] = useState<ResearchRun | null>(null);

  const researchRequest = useRef(0);
  /** Only the answer to the newest request counts. */
  const request = useRef(0);
  const writes = useRef(0);
  const queue = useRef(Promise.resolve());
  const version = useRef<string | null>(null);
  /** The request of the load on its way, and the last version heard of while it was. */
  const loading = useRef(0);
  const heard = useRef<string | null>(null);
  const wanted = useRef(new Set<Extra>());
  const fetching = useRef(new Set<Extra>());
  /** Positions on their way to the server, and where those nodes were before. */
  const unsaved = useRef(new Map<string, Position>());
  const before = useRef(new Map<string, Position>());
  const collected = useRef(new Map<string, Position>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saving = useRef(Promise.resolve());

  const fetchExtras = useCallback(
    async (kinds: readonly Extra[]): Promise<Pick<SpaceData, Extra>> => {
      const [timeline, briefing, cast] = await Promise.all([
        kinds.includes('timeline') ? api.getTimeline(spaceId) : undefined,
        kinds.includes('briefing') ? api.getBriefing(spaceId) : undefined,
        kinds.includes('cast') ? api.getCast(spaceId) : undefined,
      ]);
      return { ...(timeline && { timeline }), ...(briefing && { briefing }), ...(cast && { cast }) };
    },
    [api, spaceId],
  );

  const load = useCallback(async () => {
    // Again when another version was heard of meanwhile. Usually it is this tab's own save, which the load covers.
    for (;;) {
      const mine = ++request.current;
      loading.current = mine;
      heard.current = null;
      try {
        // First the version: a change that comes in between makes the next event differ, and is loaded then.
        const { updatedAt } = await api.getVersion(spaceId);
        const [{ space }, graph, extras] = await Promise.all([
          api.getSpace(spaceId),
          api.getGraph(spaceId),
          fetchExtras([...wanted.current]),
        ]);
        if (mine !== request.current || writes.current > 0) return;
        loading.current = 0;
        version.current = updatedAt;
        setData({ space, graph: placed(graph, unsaved.current), ...extras });
        setChoices({});
        setStale(false);
        setError(null);
        if (heard.current === null || heard.current === updatedAt) return;
      } catch (cause) {
        if (mine !== request.current || writes.current > 0) return;
        loading.current = 0;
        setError({ message: errorMessage(cause), gone: gone(cause) });
        return;
      }
    }
  }, [api, spaceId, fetchExtras]);

  useEffect(() => {
    void load();
  }, [load]);

  /** From a look at it, or from starting or stopping it. */
  const followResearch = useCallback(async (send: () => Promise<ResearchResponse>) => {
    const mine = ++researchRequest.current;
    const { run } = await send();
    if (mine === researchRequest.current) setResearch(run);
  }, []);

  const ready = data !== null;
  useEffect(() => {
    if (!ready) return;
    return watchSpace({
      open: (signal) => api.events(spaceId, signal),
      poll: () =>
        api.getVersion(spaceId).then(
          (response) => response.updatedAt,
          (cause: unknown) => {
            if (gone(cause)) void load();
            throw cause;
          },
        ),
      onVersion: (updatedAt) => {
        // While this tab is saving, its own load after the save covers the event.
        if (writes.current > 0) return;
        if (loading.current === request.current) heard.current = updatedAt;
        else if (updatedAt !== version.current) void load();
      },
      // Not worth a message: it is asked again soon.
      onResearch: () => void followResearch(() => api.getResearch(spaceId)).catch(() => {}),
    });
  }, [api, spaceId, load, ready, followResearch]);

  const savePositions = useCallback(() => {
    clearTimeout(timer.current);
    const batch = [...collected.current];
    if (batch.length === 0) return saving.current;
    collected.current.clear();
    const positions = batch.map(([entityId, { x, y }]) =>
      x === null || y === null ? { entityId, x: null, y: null } : { entityId, x, y },
    );
    saving.current = saving.current.then(async () => {
      let failed: unknown;
      try {
        for (let i = 0; i < positions.length; i += 1000) {
          await api.savePositions(spaceId, { positions: positions.slice(i, i + 1000) });
        }
      } catch (cause) {
        failed = cause;
      }
      const back = new Map<string, Position>();
      for (const [id, position] of batch) {
        // Moved again in the meantime: that move has its own save.
        if (unsaved.current.get(id) !== position) continue;
        unsaved.current.delete(id);
        if (failed) back.set(id, before.current.get(id)!);
        before.current.delete(id);
      }
      if (!failed) return;
      setData((current) => current && { ...current, graph: placed(current.graph, back) });
      setSaveError(`The position was not saved. ${errorMessage(failed)}`);
      void load();
    });
    return saving.current;
  }, [api, spaceId, load]);

  // Leaving the page or hiding the tab does not lose the last drag.
  useEffect(() => {
    const flush = () => void savePositions();
    document.addEventListener('visibilitychange', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      flush();
    };
  }, [savePositions]);

  function place(moves: readonly (readonly [string, Position])[]) {
    for (const [id, position] of moves) {
      const entity = data?.graph.entities.find((item) => item.id === id);
      if (entity && !before.current.has(id)) before.current.set(id, { x: entity.positionX, y: entity.positionY });
      unsaved.current.set(id, position);
      collected.current.set(id, position);
    }
    setSaveError(null);
    setData((current) => current && { ...current, graph: placed(current.graph, unsaved.current) });
    clearTimeout(timer.current);
  }

  function move(id: string, { x, y }: Point) {
    place([[id, { x, y }]]);
    timer.current = setTimeout(() => void savePositions(), SAVE_AFTER_MS);
  }

  function resetLayout() {
    const moved = data?.graph.entities.filter((entity) => entity.positionX !== null) ?? [];
    place(moved.map((entity) => [entity.id, { x: null, y: null }] as const));
    void savePositions();
  }

  /** A view needs more than the graph. What is already there is not asked for again. */
  function need(kinds: readonly Extra[]) {
    kinds.forEach((kind) => wanted.current.add(kind));
    if (!data || error || writes.current > 0) return;
    const missing = kinds.filter((kind) => !data[kind] && !fetching.current.has(kind));
    if (missing.length === 0) return;
    missing.forEach((kind) => fetching.current.add(kind));
    const mine = request.current;
    // A newer load asks for everything wanted itself.
    const current = () => mine === request.current && writes.current === 0;
    fetchExtras(missing)
      .then(
        (extras) => current() && setData((now) => now && { ...now, ...extras }),
        (cause: unknown) => current() && setError({ message: errorMessage(cause), gone: gone(cause) }),
      )
      .finally(() => missing.forEach((kind) => fetching.current.delete(kind)));
  }

  /** Writes go out one after the other, so the server ends where the user did. Then one load shows the result. */
  function write(send: () => Promise<unknown>) {
    request.current += 1;
    writes.current += 1;
    setSaveError(null);
    queue.current = queue.current
      .then(savePositions)
      .then(send)
      .then(
        () => {},
        (cause: unknown) => setSaveError(errorMessage(cause)),
      )
      .then(() => {
        writes.current -= 1;
        if (writes.current === 0) return load();
      });
  }

  /** A manual edit, in turn with the other writes. A failure is the caller's to show. */
  function edit<T>(send: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => write(() => send().then(resolve, reject)));
  }

  function setProgress(titleId: string, marker: SetProgressRequest) {
    setChoices((current) => ({ ...current, [titleId]: marker }));
    setStale(true);
    write(() => api.setProgress(spaceId, titleId, marker));
  }

  function setMode(mode: SpaceMode) {
    setData((current) => current && { ...current, space: { ...current.space, mode } });
    write(() => api.updateSpace(spaceId, { mode }));
  }

  /** Titles were edited: the server may have moved a marker. */
  function titlesChanged(space: SpaceDetail) {
    setData((current) => current && { ...current, space });
    setStale(true);
    void load();
  }

  function retry() {
    setError(null);
    void load();
  }

  return { api, data, error, saveError, choices, stale, need, retry, move, resetLayout, setProgress, setMode, titlesChanged, edit, research, followResearch };
}
