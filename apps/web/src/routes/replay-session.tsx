import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "../root";

export const replaySessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/replay/$sessionKey",
  component: () => (
    <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">Replay Session</h1>
  ),
});
