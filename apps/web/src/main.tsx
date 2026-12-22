import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createQueryClient } from "./lib/api";
import { resumeSession } from "./lib/auth";
import "./lib/favourites";
import { router } from "./router";
import "./styles.css";

const queryClient = createQueryClient();
const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

// After favourites.ts has asked to be told about sign-ins.
resumeSession();

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
