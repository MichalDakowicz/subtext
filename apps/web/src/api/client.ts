import {
  AddTitleResponseSchema,
  ApiErrorSchema,
  AskResponseSchema,
  AskStoppedResponseSchema,
  BeatResponseSchema,
  BriefingResponseSchema,
  CastResponseSchema,
  CastSyncResponseSchema,
  CreateMcpTokenResponseSchema,
  DeletedResponseSchema,
  EdgeResponseSchema,
  EntityResponseSchema,
  FactResponseSchema,
  GraphResponseSchema,
  KeyResponseSchema,
  ListKeysResponseSchema,
  ListMcpTokensResponseSchema,
  ListSpacesResponseSchema,
  ProgressResponseSchema,
  ResearchPlanResponseSchema,
  ResearchResponseSchema,
  SavedResponseSchema,
  SpaceResponseSchema,
  SpaceVersionResponseSchema,
  TestKeyResponseSchema,
  TimelineResponseSchema,
  TitleResponseSchema,
  TmdbSearchResponseSchema,
  TmdbTitleResponseSchema,
  type AiProviderId,
  type AskRequest,
  type CreateMcpTokenRequest,
  type CreateSpaceRequest,
  type MediaType,
  type NewBeat,
  type NewEdge,
  type NewEntity,
  type NewFact,
  type NewTitle,
  type ProviderId,
  type SaveKeyRequest,
  type SetPositionsRequest,
  type SetProgressRequest,
  type StartResearchRequest,
  type UpdateAiKeyRequest,
  type UpdateBeatRequest,
  type UpdateEdgeRequest,
  type UpdateEntityRequest,
  type UpdateFactRequest,
  type UpdateSpaceRequest,
  type UpdateTitleRequest,
} from '@subtext/shared';
import { UNREACHABLE } from '../lib/auth-config';

const TIMEOUT_MS = 20_000;
// The server asks TMDB for every season first.
const SYNC_TIMEOUT_MS = 90_000;
// The server gives up on an answer after 90 seconds, and says why.
const ASK_TIMEOUT_MS = 110_000;
const KEYS = '/api/settings/keys';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The change would also take something hidden: send it again with `confirmHidden`. */
    readonly confirmHidden = false,
    /** Where the user can put it right. */
    readonly fix?: 'settings',
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

interface ResponseSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export interface ApiOptions {
  getToken: () => string | undefined;
  /** Called on a 401: signing out sends the user to the sign-in page, which leads back here. */
  onUnauthorized: () => void;
  fetchImpl?: typeof fetch;
}

export function createApi({ getToken, onUnauthorized, fetchImpl }: ApiOptions) {
  async function call<T>(
    schema: ResponseSchema<T>,
    method: string,
    path: string,
    body?: unknown,
    timeout = TIMEOUT_MS,
    stop?: AbortSignal,
  ): Promise<T> {
    let response: Response;
    try {
      response = await (fetchImpl ?? fetch)(path, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${getToken() ?? ''}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(stop ? [stop] : [])]),
      });
    } catch {
      throw new ApiRequestError(UNREACHABLE, 0);
    }

    const payload: unknown = await response.json().catch(() => null);
    if (response.status === 401) {
      onUnauthorized();
    }
    if (!response.ok) {
      const error = ApiErrorSchema.safeParse(payload);
      throw new ApiRequestError(
        error.success ? error.data.error : `The server answered with an error (HTTP ${response.status}).`,
        response.status,
        error.success && error.data.confirmHidden,
        error.data?.fix,
      );
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ApiRequestError('The server sent an answer this page does not understand.', response.status);
    }
    return parsed.data;
  }

  const space = (id: string) => `/api/spaces/${encodeURIComponent(id)}`;
  const title = (spaceId: string, titleId: string) => `${space(spaceId)}/titles/${encodeURIComponent(titleId)}`;

  const one = (spaceId: string, kind: 'entities' | 'facts' | 'edges' | 'beats', id: string) =>
    `${space(spaceId)}/${kind}/${encodeURIComponent(id)}`;

  return {
    listSpaces: () => call(ListSpacesResponseSchema, 'GET', '/api/spaces'),
    createSpace: (body: CreateSpaceRequest) => call(SpaceResponseSchema, 'POST', '/api/spaces', body),
    getSpace: (id: string) => call(SpaceResponseSchema, 'GET', space(id)),
    updateSpace: (id: string, body: UpdateSpaceRequest) => call(SpaceResponseSchema, 'PATCH', space(id), body),
    deleteSpace: (id: string) => call(DeletedResponseSchema, 'DELETE', space(id)),
    addTitle: (spaceId: string, body: NewTitle) =>
      call(AddTitleResponseSchema, 'POST', `${space(spaceId)}/titles`, body),
    updateTitle: (spaceId: string, titleId: string, body: UpdateTitleRequest) =>
      call(TitleResponseSchema, 'PATCH', title(spaceId, titleId), body),
    deleteTitle: (spaceId: string, titleId: string) =>
      call(DeletedResponseSchema, 'DELETE', title(spaceId, titleId)),
    listKeys: () => call(ListKeysResponseSchema, 'GET', KEYS),
    saveKey: (provider: ProviderId, body: SaveKeyRequest) => call(KeyResponseSchema, 'PUT', `${KEYS}/${provider}`, body),
    updateAiKey: (provider: AiProviderId, body: UpdateAiKeyRequest) =>
      call(KeyResponseSchema, 'PATCH', `${KEYS}/${provider}`, body),
    deleteKey: (provider: ProviderId) => call(DeletedResponseSchema, 'DELETE', `${KEYS}/${provider}`),
    testKey: (provider: ProviderId) => call(TestKeyResponseSchema, 'POST', `${KEYS}/${provider}/test`),
    searchTmdb: (query: string) =>
      call(TmdbSearchResponseSchema, 'GET', `/api/tmdb/search?query=${encodeURIComponent(query)}`),
    getTmdbTitle: (mediaType: MediaType, tmdbId: number) =>
      call(TmdbTitleResponseSchema, 'GET', `/api/tmdb/titles/${mediaType}/${tmdbId}`),
    getGraph: (spaceId: string) => call(GraphResponseSchema, 'GET', `${space(spaceId)}/graph`),
    getTimeline: (spaceId: string) => call(TimelineResponseSchema, 'GET', `${space(spaceId)}/timeline`),
    getBriefing: (spaceId: string) => call(BriefingResponseSchema, 'GET', `${space(spaceId)}/briefing`),
    getCast: (spaceId: string) => call(CastResponseSchema, 'GET', `${space(spaceId)}/cast`),
    syncCast: (spaceId: string) =>
      call(CastSyncResponseSchema, 'POST', `${space(spaceId)}/cast/sync`, undefined, SYNC_TIMEOUT_MS),
    getVersion: (spaceId: string) => call(SpaceVersionResponseSchema, 'GET', `${space(spaceId)}/version`),
    getResearch: (spaceId: string) => call(ResearchResponseSchema, 'GET', `${space(spaceId)}/research`),
    planResearch: (spaceId: string, titleId: string) =>
      call(ResearchPlanResponseSchema, 'GET', `${space(spaceId)}/research/plan?titleId=${encodeURIComponent(titleId)}`),
    startResearch: (spaceId: string, body: StartResearchRequest) =>
      call(ResearchResponseSchema, 'POST', `${space(spaceId)}/research`, body),
    stopResearch: (spaceId: string) => call(ResearchResponseSchema, 'POST', `${space(spaceId)}/research/stop`),
    /** `stop` ends the waiting. The question itself ends with `stopAsk`. */
    ask: (spaceId: string, body: AskRequest, stop: AbortSignal) =>
      call(AskResponseSchema, 'POST', `${space(spaceId)}/ask`, body, ASK_TIMEOUT_MS, stop),
    stopAsk: (spaceId: string) => call(AskStoppedResponseSchema, 'POST', `${space(spaceId)}/ask/stop`),
    setProgress: (spaceId: string, titleId: string, body: SetProgressRequest) =>
      call(ProgressResponseSchema, 'PUT', `${title(spaceId, titleId)}/progress`, body),
    savePositions: (spaceId: string, body: SetPositionsRequest) =>
      call(SavedResponseSchema, 'PUT', `${space(spaceId)}/positions`, body),
    createEntity: (spaceId: string, body: NewEntity) =>
      call(EntityResponseSchema, 'POST', `${space(spaceId)}/entities`, body),
    updateEntity: (spaceId: string, id: string, body: UpdateEntityRequest) =>
      call(EntityResponseSchema, 'PATCH', one(spaceId, 'entities', id), body),
    deleteEntity: (spaceId: string, id: string, confirmHidden?: boolean) =>
      call(DeletedResponseSchema, 'DELETE', one(spaceId, 'entities', id), { confirmHidden }),
    createFact: (spaceId: string, entityId: string, body: NewFact) =>
      call(FactResponseSchema, 'POST', `${one(spaceId, 'entities', entityId)}/facts`, body),
    updateFact: (spaceId: string, id: string, body: UpdateFactRequest) =>
      call(FactResponseSchema, 'PATCH', one(spaceId, 'facts', id), body),
    deleteFact: (spaceId: string, id: string) => call(DeletedResponseSchema, 'DELETE', one(spaceId, 'facts', id)),
    createEdge: (spaceId: string, body: NewEdge) => call(EdgeResponseSchema, 'POST', `${space(spaceId)}/edges`, body),
    updateEdge: (spaceId: string, id: string, body: UpdateEdgeRequest) =>
      call(EdgeResponseSchema, 'PATCH', one(spaceId, 'edges', id), body),
    deleteEdge: (spaceId: string, id: string) => call(DeletedResponseSchema, 'DELETE', one(spaceId, 'edges', id)),
    createBeat: (spaceId: string, body: NewBeat) => call(BeatResponseSchema, 'POST', `${space(spaceId)}/beats`, body),
    updateBeat: (spaceId: string, id: string, body: UpdateBeatRequest) =>
      call(BeatResponseSchema, 'PATCH', one(spaceId, 'beats', id), body),
    deleteBeat: (spaceId: string, id: string, confirmHidden?: boolean) =>
      call(DeletedResponseSchema, 'DELETE', one(spaceId, 'beats', id), { confirmHidden }),
    /** The open answer of the event stream. Not `call`: it stays open, and it carries the token no EventSource could. */
    events: (spaceId: string, signal: AbortSignal) =>
      (fetchImpl ?? fetch)(`${space(spaceId)}/events`, {
        headers: { Accept: 'text/event-stream', Authorization: `Bearer ${getToken() ?? ''}` },
        signal,
      }),
    listMcpTokens: () => call(ListMcpTokensResponseSchema, 'GET', '/api/settings/mcp-tokens'),
    createMcpToken: (body: CreateMcpTokenRequest) =>
      call(CreateMcpTokenResponseSchema, 'POST', '/api/settings/mcp-tokens', body),
    revokeMcpToken: (id: string) =>
      call(DeletedResponseSchema, 'DELETE', `/api/settings/mcp-tokens/${encodeURIComponent(id)}`),
    deleteAccount: () => call(DeletedResponseSchema, 'DELETE', '/api/auth/account', { confirmation: 'DELETE' }),
  };
}

export type Api = ReturnType<typeof createApi>;
