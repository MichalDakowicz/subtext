import type { CanvasEntity } from './graph';

/** A link between two cards on the canvas. `from` is the card that acts. */
export interface Tie {
  from: string;
  to: string;
  confirmed: boolean;
}

/** Cards that belong together. */
export interface Region {
  id: string;
  /** The card it is named after. `null` while it has too few cards for a name, and for cards that nothing links. */
  name: string | null;
  /** The team or house its characters share, as written on them. */
  team: string | null;
  members: string[];
}

/** One or two cards need no name above them. */
export const NAMED_FROM = 3;
export const LOOSE = 'loose';

/** "The Fremen" and "Fremen" are the same. */
const teamName = (text: string) => text.trim().toLowerCase().replace(/^the\s+/, '');

/** The team a character belonged to first. A note such as "on paper" makes it another one, which no card has. */
function teamOf(entity: CanvasEntity): string | null {
  const [first] = (entity.department ?? '').split(' / ');
  return entity.kind === 'character' && first?.trim() ? teamName(first) : null;
}

/**
 * Finds a region for every fresh card; who has one keeps it. Teams come first, because they are written
 * on the cards: they hold what is known when a card is first seen, so they tell nothing that comes later.
 * The links decide the rest.
 */
export function joinRegions(regions: Region[], entities: ReadonlyMap<string, CanvasEntity>, ties: readonly Tie[], fresh: readonly string[]) {
  const linked = new Map<string, { other: string; weight: number }[]>();
  for (const { from, to, confirmed } of ties) {
    const weight = confirmed ? 1.25 : 1;
    // A motif goes to what it is about: the card it points at counts more.
    linked.set(from, [...(linked.get(from) ?? []), { other: to, weight: weight + 0.5 }]);
    linked.set(to, [...(linked.get(to) ?? []), { other: from, weight }]);
  }
  const links = (id: string) => linked.get(id) ?? [];
  // A region of cards that nothing links has no card as its id.
  const kind = (id: string) => entities.get(id)?.kind;
  const regionOf = new Map(regions.flatMap((region) => region.members.map((id) => [id, region] as const)));
  const left = new Set(fresh);

  const join = (id: string, region: Region) => {
    region.members.push(id);
    regionOf.set(id, region);
    left.delete(id);
  };
  const start = (id: string, team: string | null = null) => {
    const region: Region = { id, name: null, team, members: [] };
    regions.push(region);
    join(id, region);
    return region;
  };

  const teams = new Map<string, string[]>();
  for (const id of left) {
    const team = teamOf(entities.get(id)!);
    if (team) teams.set(team, [...(teams.get(team) ?? []), id]);
  }

  // A faction or place with enough cards of its own. One that hangs on a much better connected card is a detail of that card.
  const hubs = [...left].filter((id) => {
    if (kind(id) !== 'faction' && kind(id) !== 'place') return false;
    const own = new Set([...(teams.get(teamName(entities.get(id)!.name)) ?? []), ...links(id).map(({ other }) => other)]);
    const cards = [...own].filter((other) => kind(other) !== 'faction');
    const busiest = Math.max(0, ...links(id).map(({ other }) => links(other).length));
    return cards.length >= Math.max(2, busiest / 3);
  });
  for (const id of hubs) {
    const isPartOf = kind(id) === 'place' && links(id).some(({ other }) => kind(other) === 'faction');
    if (!isPartOf) start(id, teamName(entities.get(id)!.name));
  }

  for (const [team, members] of teams) {
    const card = [...regionOf.keys()].find((id) => kind(id) === 'faction' && teamName(entities.get(id)!.name) === team);
    const region = regions.find((item) => item.team === team) ?? (card && regionOf.get(card));
    for (const id of members) {
      const faction = links(id)
        .map(({ other }) => regionOf.get(other))
        .find((item) => item && kind(item.id) === 'faction' && links(item.id).some(({ other }) => other === id));
      if (region) join(id, region);
      else if (members.length === 1 && faction) join(id, faction);
      else join(id, regions.find((item) => item.team === team) ?? start(id, team));
    }
  }

  while (left.size > 0) {
    const among = (id: string) => links(id).filter(({ other }) => left.has(other)).length;
    let best: { id: string; region: Region; pull: number } | null = null;
    let sure = false;
    for (const id of left) {
      const pulls = new Map<Region, number>();
      for (const { other, weight } of links(id)) {
        const region = regionOf.get(other);
        if (region) pulls.set(region, (pulls.get(region) ?? 0) + weight + (region.id === other ? 1 : 0));
      }
      for (const [region, pull] of pulls) {
        // Somebody at the centre of more than ties them to a region is a centre of their own.
        const isSure = pull >= among(id);
        if (!best || Number(isSure) - Number(sure) > 0 || (isSure === sure && pull > best.pull)) [best, sure] = [{ id, region, pull }, isSure];
      }
    }
    const centre = [...left].reduce((a, b) => (among(b) > among(a) ? b : a));
    if (best && (sure || among(centre) < NAMED_FROM)) join(best.id, best.region);
    else if (among(centre) > 0) start(centre);
    else join(centre, regions.find(({ id }) => id === LOOSE) ?? regions[regions.push({ id: LOOSE, name: null, team: null, members: [] }) - 1]!);
  }

  for (const region of regions) {
    if (region.name !== null || region.id === LOOSE || region.members.length < NAMED_FROM) continue;
    const own = (id: string) => links(id).filter(({ other }) => regionOf.get(other) === region).length;
    const isTeam = (id: string) => kind(id) === 'faction' && teamName(entities.get(id)!.name) === region.team;
    region.name = region.members.find(isTeam) ?? region.members.reduce((a, b) => (own(b) > own(a) || (own(b) === own(a) && links(b).length > links(a).length) ? b : a));
  }
}
