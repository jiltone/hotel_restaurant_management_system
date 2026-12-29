import Constants from 'expo-constants';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { ApiClient, ApiRequestError, type AuthUser, type TokenPair } from '@tev/shared';
import { storage, uuid } from './storage';

const K = { refresh: 'tev.refreshToken', apiUrl: 'tev.apiUrl', deviceId: 'tev.deviceId' };

/** In development, point at the machine running Metro (same LAN IP), port 4000. */
function defaultApiUrl(): string {
  if (Platform.OS === 'web') return 'http://localhost:4000/v1';
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:4000/v1` : 'http://localhost:4000/v1';
}

interface SessionState {
  ready: boolean;
  user: AuthUser | null;
  apiUrl: string;
  deviceId: string;
  client: ApiClient;
  login(username: string, password: string): Promise<string | null>;
  logout(): Promise<void>;
  setApiUrl(url: string): Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [apiUrl, setApiUrlState] = useState(defaultApiUrl());
  const [deviceId, setDeviceId] = useState('');
  const access = useRef<string | null>(null);
  const refresh = useRef<string | null>(null);

  const clear = useCallback(async () => {
    access.current = null;
    refresh.current = null;
    setUser(null);
    await storage.remove(K.refresh);
  }, []);

  const client = useMemo(() => {
    const c: ApiClient = new ApiClient(defaultApiUrl(), {
      getAccessToken: async () => access.current,
      refresh: async () => {
        if (!refresh.current) return null;
        try {
          accept(await c.refreshTokens(refresh.current));
          return access.current;
        } catch (e) {
          if (e instanceof ApiRequestError && e.status === 401) await clear();
          return null;
        }
      },
      onUnauthorized: () => void clear(),
    });
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function accept(pair: TokenPair) {
    access.current = pair.accessToken;
    refresh.current = pair.refreshToken;
    setUser(pair.user);
    void storage.set(K.refresh, pair.refreshToken);
  }

  // Boot: load config and try to resume the previous session.
  useEffect(() => {
    (async () => {
      const savedUrl = await storage.get(K.apiUrl);
      if (savedUrl) {
        setApiUrlState(savedUrl);
        client.setBaseUrl(savedUrl);
      }
      let id = await storage.get(K.deviceId);
      if (!id) {
        id = uuid();
        await storage.set(K.deviceId, id);
      }
      setDeviceId(id);
      const rt = await storage.get(K.refresh);
      if (rt) {
        refresh.current = rt;
        try {
          accept(await client.refreshTokens(rt));
        } catch (e) {
          if (e instanceof ApiRequestError) await clear();
        }
      }
      setReady(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value: SessionState = {
    ready,
    user,
    apiUrl,
    deviceId,
    client,
    async login(username, password) {
      try {
        const pair = await client.login({
          username,
          password,
          deviceId,
          deviceName: `${Platform.OS} phone`,
          deviceKind: 'mobile',
        });
        accept(pair);
        return null;
      } catch (e) {
        return e instanceof ApiRequestError ? e.message : 'Cannot reach the server';
      }
    },
    async logout() {
      const rt = refresh.current;
      await clear();
      if (rt) await client.logout(rt).catch(() => undefined);
    },
    async setApiUrl(url) {
      const clean = url.trim().replace(/\/$/, '');
      setApiUrlState(clean);
      client.setBaseUrl(clean);
      await storage.set(K.apiUrl, clean);
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession must be used inside SessionProvider');
  return s;
}
