import { mock } from 'node:test';

type Button = { style: string; onPress: () => void };
export const Alert = {
  alert: mock.fn((_title: string, _message?: string, _buttons?: Button[]) => {}),
};
export const Platform = { OS: 'ios' };
export const store = new Map<string, string>();
export default {
  getItem: async (key: string) => store.get(key),
  setItem: async (key: string, value: string) => store.set(key, value),
  removeItem: async (key: string) => store.delete(key),
  multiRemove: async (keys: string[]) => keys.forEach((key) => store.delete(key)),
};
export const setItemAsync = async (key: string, value: string) => store.set(key, value);
export const deleteItemAsync = async (key: string) => store.delete(key);

export class StaleDeleteAcknowledgement extends Error {}
export const authApi = {
  get: mock.fn(async (_url: string) => ({ data: { provider: 'apple', nickname: '학생A' } })),
  delete: mock.fn(async (_url: string, _options: unknown) => ({ data: 'ok' })),
};
export const publicApi = {
  post: mock.fn(async (_url: string, _body: unknown): Promise<{ data: unknown }> => ({ data: { state: 'expected' } })),
  delete: mock.fn(),
};
export const randomUUID = () => 'random';
export const CryptoDigestAlgorithm = { SHA256: 'sha256' };
export const CryptoEncoding = { BASE64: 'base64' };
export const digestStringAsync = async () => 'abc+/=';
export const openAuthSessionAsync = mock.fn(async (_url: string, _returnUrl: string) => ({
  type: 'success', url: 'moadongapp://auth?ticket=once&state=expected',
}));

export const getApps = () => [{}];
export const getMessaging = () => ({});
export const deleteToken = mock.fn(async () => {});
export const setNotificationHandler = () => {};
export const PermissionsAndroid = {}, firebaseConfig = {}, AuthorizationStatus = { AUTHORIZED: 1, NOT_DETERMINED: -1 }, FirebaseMessagingTypes = {};
export const initializeApp = mock.fn();
export const getToken = mock.fn(async () => 'old');
export const getAPNSToken = mock.fn(async (): Promise<string | null> => 'apns');
export const hasPermission = mock.fn(async () => AuthorizationStatus.AUTHORIZED);
export const onMessage = mock.fn(), onTokenRefresh = mock.fn(), requestPermission = mock.fn(async () => AuthorizationStatus.AUTHORIZED);
export const setBackgroundMessageHandler = mock.fn(), refreshAccessToken = mock.fn(), getMixpanel = mock.fn();

export const getLocales = () => [];
export const track = mock.fn((_event: string, _properties: Record<string, unknown>) => {});
export const Mixpanel = class {
  init = async () => {};
  identify = async () => {};
  track = track;
};
