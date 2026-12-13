import { render, screen } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { AppShell } from "./AppShell";

const DISCLAIMER =
  "Unofficial. Not associated with Formula 1 companies. F1 and related marks are trademarks of Formula One Licensing B.V.";

async function renderShell() {
  const rootRoute = createRootRoute({ component: AppShell });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <p>home</p>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
}

describe("AppShell", () => {
  it("renders nav links", async () => {
    await renderShell();
    for (const name of ["Live", "Replay", "Standings", "Calendar"]) {
      expect(await screen.findByRole("link", { name })).toBeTruthy();
    }
  });

  it("renders the footer disclaimer verbatim", async () => {
    await renderShell();
    const footer = await screen.findByRole("contentinfo");
    expect((footer.textContent ?? "").trim()).toBe(DISCLAIMER);
  });
});
