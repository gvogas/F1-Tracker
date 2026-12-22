import { createRouter, type RouterHistory } from "@tanstack/react-router";
import { RouteError, RouteNotFound } from "./components/RouteFallbacks";
import { rootRoute } from "./root";
import { calendarRoute } from "./routes/calendar";
import { driverRoute } from "./routes/driver";
import { homeRoute } from "./routes/home";
import { liveRoute } from "./routes/live";
import { profileRoute } from "./routes/profile";
import { replayRoute } from "./routes/replay";
import { replaySessionRoute } from "./routes/replay-session";
import { standingsRoute } from "./routes/standings";

const routeTree = rootRoute.addChildren([
  homeRoute,
  liveRoute,
  replayRoute,
  replaySessionRoute,
  standingsRoute,
  calendarRoute,
  driverRoute,
  profileRoute,
]);

/** `history` defaults to the browser's; tests pass a memory one. */
export const createAppRouter = (history?: RouterHistory) =>
  createRouter({
    routeTree,
    scrollRestoration: true,
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: RouteNotFound,
    ...(history ? { history } : {}),
  });

export const router = createAppRouter();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
