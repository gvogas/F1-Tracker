import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "../root";

export const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">Home</h1>,
});
