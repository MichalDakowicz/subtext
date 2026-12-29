import { describe, expect, it } from 'vitest';
import { changedFields } from './draft';

const fact = { content: 'Old', sourceTitleId: 'show', sourceSeason: 1, sourceEpisode: 2 };

describe('changedFields', () => {
  it('sends title, season and episode together, and leaves what was not touched', () => {
    expect(changedFields('fact', fact, { ...fact, sourceEpisode: 3 })).toEqual({
      sourceTitleId: 'show',
      sourceSeason: 1,
      sourceEpisode: 3,
    });
    // Sending the whole record would overwrite what another device changed meanwhile.
    expect(changedFields('fact', fact, { ...fact, content: 'New' })).toEqual({ content: 'New' });
  });
});
