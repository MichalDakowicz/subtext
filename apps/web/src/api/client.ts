import {
  AddTitleResponseSchema,
  ApiErrorSchema,
  DeletedResponseSchema,
  ListSpacesResponseSchema,
  SpaceResponseSchema,
  TitleResponseSchema,
  type CreateSpaceRequest,
  type NewTitle,
  type UpdateSpaceRequest,
  type UpdateTitleRequest,
} from '@subtext/shared';

const TIMEOUT_MS = 20_000;
const UNREACHABLE = 'Could not reach the server. Check your connection and try again.';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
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
  async function call<T>(schema: ResponseSchema<T>, method: string, path: string, body?: unknown): Promise<T> {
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
        signal: AbortSignal.timeout(TIMEOUT_MS),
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
    deleteAccount: () => call(DeletedResponseSchema, 'DELETE', '/api/auth/account', { confirmation: 'DELETE' }),
  };
}

export type Api = ReturnType<typeof createApi>;
