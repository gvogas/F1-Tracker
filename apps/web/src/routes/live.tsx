import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "../root";

export const liveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/live",
  component: () => <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">Live</h1>,
});
