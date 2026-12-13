import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "../root";

export const standingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/standings/{-$season}",
  component: () => <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">Standings</h1>,
});
