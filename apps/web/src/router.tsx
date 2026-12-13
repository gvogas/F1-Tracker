import { createRouter } from "@tanstack/react-router";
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

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
