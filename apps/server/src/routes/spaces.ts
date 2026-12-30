import {
  CreateSpaceRequestSchema,
  NewTitleSchema,
  UpdateSpaceRequestSchema,
  UpdateTitleRequestSchema,
  type AddTitleResponse,
  type DeletedResponse,
  type ListSpacesResponse,
  type SpaceResponse,
  type TitleResponse,
} from '@subtext/shared';
import { Hono, type Context } from 'hono';
import type { ServerConfig } from '../config.js';
import { createUserClient } from '../db/clients.js';
import { loadShown } from '../db/content.js';
import * as spaces from '../db/spaces.js';
import { fail, idParam, readBody, type AuthEnv } from '../http.js';

export function spaceRoutes(config: ServerConfig) {
  const routes = new Hono<AuthEnv>();
  const dbOf = (c: Context<AuthEnv>) => createUserClient(config, c.var.user.accessToken);

  routes.get('/', async (c) => {
    const db = dbOf(c);
    const list = await Promise.all(
      (await spaces.listSpaces(db)).map(async ({ hasCast, ...space }) => {
        if (!hasCast) {
          return [space];
        }
        const shown = await loadShown(db, { userId: c.var.user.userId, spaceId: space.id });
        return shown ? [{ ...space, counts: { entities: shown.length, cast: shown.filter(({ kind }) => kind === 'character').length } }] : [];
      }),
    );
    return c.json<ListSpacesResponse>({ spaces: list.flat() });
  });

  routes.post('/', async (c) => {
    const request = await readBody(c, CreateSpaceRequestSchema);
    return c.json<SpaceResponse>({ space: await spaces.createSpace(dbOf(c), request) }, 201);
  });

  routes.get('/:id', async (c) => {
    const space = await spaces.getSpace(dbOf(c), idParam(c, 'id'));
    return space ? c.json<SpaceResponse>({ space }) : fail(404, 'Space not found');
  });

  routes.patch('/:id', async (c) => {
    const id = idParam(c, 'id');
    const changes = await readBody(c, UpdateSpaceRequestSchema);
    const space = await spaces.updateSpace(dbOf(c), id, changes);
    return space ? c.json<SpaceResponse>({ space }) : fail(404, 'Space not found');
  });

  routes.delete('/:id', async (c) => {
    const deleted = await spaces.deleteSpace(dbOf(c), idParam(c, 'id'));
    return deleted ? c.json<DeletedResponse>({ deleted: true }) : fail(404, 'Space not found');
  });

  routes.post('/:id/titles', async (c) => {
    const id = idParam(c, 'id');
    const title = await readBody(c, NewTitleSchema);
    const added = await spaces.addTitle(dbOf(c), id, title);
    return added ? c.json<AddTitleResponse>(added, 201) : fail(404, 'Space not found');
  });

  routes.patch('/:id/titles/:titleId', async (c) => {
    const [id, titleId] = [idParam(c, 'id'), idParam(c, 'titleId')];
    const changes = await readBody(c, UpdateTitleRequestSchema);
    const title = await spaces.updateTitle(dbOf(c), id, titleId, changes);
    return title ? c.json<TitleResponse>({ title }) : fail(404, 'Title not found');
  });

  routes.delete('/:id/titles/:titleId', async (c) => {
    const result = await spaces.deleteTitle(dbOf(c), idParam(c, 'id'), idParam(c, 'titleId'));
    if (result === 'last_title') {
      return fail(400, 'A space needs at least one title. Delete the space instead.');
    }
    return result === 'deleted' ? c.json<DeletedResponse>({ deleted: true }) : fail(404, 'Title not found');
  });

  return routes;
}
