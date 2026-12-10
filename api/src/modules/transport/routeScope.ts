export type RouteLocations = {
  origin_country?: string | null;
  destination_country?: string | null;
};

export function isDomesticRoute(facts: RouteLocations): boolean {
  return Boolean(facts.origin_country && facts.origin_country === facts.destination_country);
}
