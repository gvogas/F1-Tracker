import type { DriverRef, TeamRef } from "@slipstream/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ApiError } from "../lib/api";

export const labelClass = "text-[11px] font-semibold uppercase tracking-[0.14em] text-muted";
export const thClass = `${labelClass} whitespace-nowrap px-2 py-2 text-left`;

/** Props for one link in a `LinkRow`. */
export const tab = (active: boolean) => ({
  className: `-ml-px border border-line px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.1em] hover:text-text ${
    active ? "bg-bg-2 text-text" : "text-muted"
  }`,
  "aria-current": active ? ("page" as const) : undefined,
});

/** A joined row of links that switch the season or view. */
export function LinkRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav aria-label={label} className="flex pl-px">
      {children}
    </nav>
  );
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <title>{`${title} · Slipstream`}</title>
      <h1 className="text-xl font-extrabold uppercase tracking-[0.1em]">{title}</h1>
      {children}
    </div>
  );
}

export function Panel({
  title,
  note,
  children,
}: {
  title: string;
  note?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 border border-line bg-bg-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-line px-3 py-2.5">
        <h2 className={labelClass}>{title}</h2>
        {note && <p className="text-[11px] text-muted">{note}</p>}
      </div>
      {children}
    </section>
  );
}

export function Message({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="border border-line bg-bg-1 px-4 py-8 text-center">
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

/** Renders a query's data, or its loading or error state. */
export function QueryView<T>({
  query,
  loading,
  children,
}: {
  query: UseQueryResult<T>;
  loading: string;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) {
    return (
      <p role="status" className="px-3 py-8 text-center text-sm text-muted">
        {loading}
      </p>
    );
  }
  // A failed refresh keeps showing what was loaded before.
  if (query.isLoadingError) {
    const { error } = query;
    if (error instanceof ApiError && error.status === 404) {
      return <Message title="Not found">{error.message}</Message>;
    }
    return (
      <div role="alert">
        <Message title="Could not load this data">
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-2 cursor-pointer border border-line px-3 py-1.5 text-text hover:bg-bg-2"
          >
            Try again
          </button>
        </Message>
      </div>
    );
  }
  return children(query.data);
}

export function TeamBar({ team }: { team: TeamRef | null }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-4 w-1 shrink-0 bg-dim"
      style={team?.colour ? { background: team.colour } : undefined}
    />
  );
}

export function DriverLink({ driver, season }: { driver: DriverRef; season?: number }) {
  return (
    <Link
      to="/drivers/$driverId"
      params={{ driverId: driver.id }}
      search={season === undefined ? {} : { season }}
      className="hover:underline"
    >
      <span className="hidden text-muted sm:inline">{driver.firstName}</span>{" "}
      <span className="font-bold">{driver.lastName}</span>
    </Link>
  );
}
