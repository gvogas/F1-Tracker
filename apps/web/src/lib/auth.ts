import type { SupabaseClient } from "@supabase/supabase-js";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

const URL_ = import.meta.env["VITE_SUPABASE_URL"] as string | undefined;
const KEY = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined;
const STORAGE_KEY = "slipstream-auth";

/** Accounts are optional: without a Supabase project the app works, minus signing in. */
export const authEnabled = Boolean(URL_ && KEY);

export interface AuthState {
  status: "loading" | "signed-out" | "signed-in";
  name: string | null;
}
const store = createStore<AuthState>()(() => ({ status: "signed-out", name: null }));
export const useAuth = (): AuthState => useStore(store);

type SignInListener = (token: string, fresh: boolean) => void;
const signInListeners = new Set<SignInListener>();
/** Called with an access token once per visit; `fresh` unless the sign-in was remembered. */
export const onSignIn = (listener: SignInListener): void => void signInListeners.add(listener);
const signOutListeners = new Set<() => void>();
export const onSignOut = (listener: () => void): void => void signOutListeners.add(listener);

/** GitHub has just sent the browser back with a sign-in. */
let fresh = false;

let client: Promise<SupabaseClient> | null = null;

/** Loads Supabase's library the first time someone needs it: most visitors never sign in. */
function getClient(): Promise<SupabaseClient> {
  client ??= load().catch((err: unknown) => {
    // Forget the failure, so that the next call tries again.
    client = null;
    throw err;
  });
  return client;
}

async function load(): Promise<SupabaseClient> {
  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient(URL_!, KEY!, {
    auth: { flowType: "pkce", storageKey: STORAGE_KEY },
  });
  supabase.auth.onAuthStateChange((event, session) => {
    const before = store.getState().status;
    const data = session?.user.user_metadata as { user_name?: string } | undefined;
    store.setState(
      session
        ? { status: "signed-in", name: data?.user_name ?? session.user.email ?? null }
        : { status: "signed-out", name: null },
    );
    if (session && before !== "signed-in") {
      for (const listener of signInListeners) listener(session.access_token, fresh);
    }
    if (event === "SIGNED_OUT") for (const listener of signOutListeners) listener();
  });
  return supabase;
}

/** Picks up a remembered session, or one that GitHub has just sent the browser back with. */
export function resumeSession(): void {
  if (!authEnabled) return;
  fresh = new URLSearchParams(location.search).has("code");
  if (!fresh && localStorage.getItem(STORAGE_KEY) === null) return;
  store.setState({ status: "loading" });
  getClient().catch(() => store.setState({ status: "signed-out" }));
}

export async function signIn(): Promise<void> {
  const { auth } = await getClient();
  const { error } = await auth.signInWithOAuth({
    provider: "github",
    options: { redirectTo: `${location.origin}/profile` },
  });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  const { auth } = await getClient();
  const { error } = await auth.signOut({ scope: "local" });
  if (error) throw error;
}

/** A current access token, refreshed when needed, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  if (client === null) return null;
  const { data } = await (await client).auth.getSession();
  return data.session?.access_token ?? null;
}
