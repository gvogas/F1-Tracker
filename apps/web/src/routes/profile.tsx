import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "../root";

export const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/profile",
  component: () => <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">Profile</h1>,
});
