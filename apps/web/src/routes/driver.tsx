import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "../root";

export const driverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/drivers/$driverId",
  component: () => <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">Driver</h1>,
});
