import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  GoogleAuthProvider,
  type User,
} from "firebase/auth";
import { auth } from "../firebase";

const DEV_BYPASS_USER = {
  uid: "dev-bypass-user",
  email: "dev@topotel.local",
  displayName: "Dev Bypass",
  photoURL: null,
  providerData: [],
} as unknown as User;

const DEV_BYPASS_STORAGE_KEY = "topotel_dev_auth_bypass";

function isDevHost(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1";
}

function readDevBypassEnabled(): boolean {
  if (!isDevHost()) return false;
  return window.localStorage.getItem(DEV_BYPASS_STORAGE_KEY) !== "0";
}

function writeDevBypassEnabled(enabled: boolean) {
  if (!isDevHost()) return;
  window.localStorage.setItem(DEV_BYPASS_STORAGE_KEY, enabled ? "1" : "0");
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  photoURL: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

function resolvePhotoURL(user: User | null): string | null {
  if (!user) return null;
  if (user.photoURL) return user.photoURL;
  const google = user.providerData?.find((p) => p.providerId === "google.com");
  return google?.photoURL ?? null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const googleProvider = new GoogleAuthProvider();

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [photoURL, setPhotoURL] = useState<string | null>(null);
  const [devBypassEnabled, setDevBypassEnabled] = useState<boolean>(() => readDevBypassEnabled());

  useEffect(() => {
    if (devBypassEnabled) {
      setUser(DEV_BYPASS_USER);
      setPhotoURL(null);
      setLoading(false);
      return () => {};
    }

    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setPhotoURL(resolvePhotoURL(u));
      setLoading(false);

      if (u) {
        try {
          await u.reload();
          setPhotoURL(resolvePhotoURL(u));
        } catch {
          // reload may fail offline — keep the initial value
        }
      }
    });
    return unsubscribe;
  }, [devBypassEnabled]);

  const signInWithGoogle = useCallback(async () => {
    writeDevBypassEnabled(false);
    setDevBypassEnabled(false);
    const result = await signInWithPopup(auth, googleProvider);
    setPhotoURL(resolvePhotoURL(result.user));
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    writeDevBypassEnabled(false);
    setDevBypassEnabled(false);
    await signInWithEmailAndPassword(auth, email, password);
  }, []);

  const signUpWithEmail = useCallback(async (email: string, password: string) => {
    writeDevBypassEnabled(false);
    setDevBypassEnabled(false);
    await createUserWithEmailAndPassword(auth, email, password);
  }, []);

  const signOut = useCallback(async () => {
    writeDevBypassEnabled(false);
    setDevBypassEnabled(false);
    await firebaseSignOut(auth);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, loading, photoURL, signInWithGoogle, signInWithEmail, signUpWithEmail, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
