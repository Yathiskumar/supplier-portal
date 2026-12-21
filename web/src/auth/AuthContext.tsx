import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, readSession, setSignedOutHandler, writeSession } from "../api/client";
import type { User } from "../api/types";

interface Session {
  token: string;
  user: User;
}
interface AuthValue {
  user: User | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

// Holds who is signed in and shares it with every screen.
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => readSession<Session>());
  const queryClient = useQueryClient();

  const signOut = useCallback(() => {
    writeSession(null);
    setSession(null);
    queryClient.clear(); // the next user must not see this user's cached data
  }, [queryClient]);

  const signIn = useCallback(async (email: string, password: string) => {
    const next = await api<Session>("/auth/login", { method: "POST", body: { email, password } });
    writeSession(next);
    setSession(next);
  }, []);

  useEffect(() => setSignedOutHandler(signOut), [signOut]);

  const value = useMemo(() => ({ user: session?.user ?? null, signIn, signOut }), [session, signIn, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
