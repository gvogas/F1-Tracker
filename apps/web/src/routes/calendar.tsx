import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "../root";

export const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/calendar/{-$season}",
  component: () => <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">Calendar</h1>,
});
