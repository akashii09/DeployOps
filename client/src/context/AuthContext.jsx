import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as authService from '../services/authService';
import {
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from '../services/axiosClient';
import { AUTH_SESSION_EXPIRED_EVENT } from '../utils/constants';
import { extractApiError } from '../utils/apiHelpers';

export const AuthContext = createContext(null);

// Shared across React StrictMode simulated remounts for the same token.
let inFlightInitToken = null;
let inFlightInitPromise = null;

export function AuthProvider({ children }) {
  const initialToken = getStoredToken();
  const [token, setToken] = useState(initialToken);
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(Boolean(initialToken));
  const [initializationError, setInitializationError] = useState(null);

  const isMountedRef = useRef(true);
  const authEpochRef = useRef(0);

  const initializeSession = useCallback(async ({ forceRetry = false } = {}) => {
    const requestEpoch = authEpochRef.current;
    const storedToken = getStoredToken();

    if (!storedToken) {
      if (isMountedRef.current && authEpochRef.current === requestEpoch) {
        setToken(null);
        setUser(null);
        setInitializationError(null);
        setIsLoading(false);
      }
      return;
    }

    if (isMountedRef.current && authEpochRef.current === requestEpoch) {
      setToken(storedToken);
      setInitializationError(null);
      setIsLoading(true);
    }

    try {
      if (
        forceRetry ||
        !inFlightInitPromise ||
        inFlightInitToken !== storedToken
      ) {
        inFlightInitToken = storedToken;
        inFlightInitPromise = authService.getCurrentUser().finally(() => {
          if (inFlightInitToken === storedToken) {
            inFlightInitToken = null;
            inFlightInitPromise = null;
          }
        });
      }

      const data = await inFlightInitPromise;

      if (!isMountedRef.current || authEpochRef.current !== requestEpoch) {
        return;
      }

      setToken(storedToken);
      setUser(data?.user ?? null);
      setInitializationError(null);
      setIsLoading(false);
    } catch (error) {
      if (!isMountedRef.current || authEpochRef.current !== requestEpoch) {
        return;
      }

      const parsed = extractApiError(
        error,
        'Unable to verify your current session.'
      );

      if (parsed.status === 401) {
        clearStoredToken();
        setToken(null);
        setUser(null);
        setInitializationError(null);
      } else if (parsed.status === 403) {
        // Retain token and surface account restriction distinctly from network/5xx errors.
        setToken(storedToken);
        setUser(null);
        setInitializationError({
          type: 'restricted',
          status: 403,
          message:
            parsed.message ||
            'Your account is currently inactive or restricted. Please contact an administrator.',
        });
      } else {
        // Network or 5xx/429 failure: preserve token and expose recoverable retry state.
        setToken(storedToken);
        setUser(null);
        setInitializationError({
          type: parsed.isNetworkError ? 'network' : 'server',
          status: parsed.status,
          message: parsed.message,
        });
      }

      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    initializeSession();

    return () => {
      isMountedRef.current = false;
    };
  }, [initializeSession]);

  useEffect(() => {
    const handleSessionExpired = () => {
      authEpochRef.current += 1;
      inFlightInitToken = null;
      inFlightInitPromise = null;
      clearStoredToken();

      setToken((prev) => (prev === null ? prev : null));
      setUser((prev) => (prev === null ? prev : null));
      setInitializationError((prev) => (prev === null ? prev : null));
      setIsLoading((prev) => (prev === false ? prev : false));
    };

    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => {
      window.removeEventListener(
        AUTH_SESSION_EXPIRED_EVENT,
        handleSessionExpired
      );
    };
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const data = await authService.login({ email, password });

    authEpochRef.current += 1;
    inFlightInitToken = null;
    inFlightInitPromise = null;

    setStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setInitializationError(null);
    setIsLoading(false);

    return data;
  }, []);

  const register = useCallback(async ({ name, email, password }) => {
    return authService.register({ name, email, password });
  }, []);

  const logout = useCallback(() => {
    authEpochRef.current += 1;
    inFlightInitToken = null;
    inFlightInitPromise = null;
    clearStoredToken();

    setToken(null);
    setUser(null);
    setInitializationError(null);
    setIsLoading(false);
  }, []);

  const retrySessionInitialization = useCallback(() => {
    return initializeSession({ forceRetry: true });
  }, [initializeSession]);

  const value = useMemo(
    () => ({
      user,
      token,
      isAuthenticated: Boolean(user && token),
      isLoading,
      initializationError,
      login,
      register,
      logout,
      retrySessionInitialization,
    }),
    [
      user,
      token,
      isLoading,
      initializationError,
      login,
      register,
      logout,
      retrySessionInitialization,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
