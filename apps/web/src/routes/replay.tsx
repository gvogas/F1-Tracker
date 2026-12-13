import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "../root";

export const replayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/replay",
  component: () => <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">Replay</h1>,
});
