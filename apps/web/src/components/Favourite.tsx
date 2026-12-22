import { isFavourite, useFavourites } from "../lib/favourites";

/** A star after the name of a favourite driver, team, or driver of that team. */
export function Favourite({
  driverId,
  teamId,
}: {
  driverId: string | null;
  teamId: string | null | undefined;
}) {
  if (!isFavourite(useFavourites(), driverId, teamId)) return null;
  return (
    <span role="img" aria-label="Favourite" title="Favourite" className="text-xs">
      ★
    </span>
  );
}
