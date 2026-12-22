import { Link, type ErrorComponentProps } from "@tanstack/react-router";
import { Message, PageHeader } from "./ui";

/** Shown in place of a page that failed to render. The rest of the app stays usable. */
export function RouteError({ reset }: ErrorComponentProps) {
  return (
    <div role="alert">
      <PageHeader title="Something went wrong" />
      <Message title="This page could not be shown">
        <button
          type="button"
          onClick={reset}
          className="mt-2 cursor-pointer border border-line px-3 py-1.5 text-text hover:bg-bg-2"
        >
          Try again
        </button>
      </Message>
    </div>
  );
}

export function RouteNotFound() {
  return (
    <>
      <PageHeader title="Not found" />
      <Message title="There is no such page">
        <Link to="/" className="text-text underline">
          Go to the start page
        </Link>
      </Message>
    </>
  );
}
