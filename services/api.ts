/**
 * Axios 설정 및 기본 API 클라이언트
 */

import type { ApiErrorResponse } from '@/types/club.types';
import axios, { type AxiosError, type AxiosInstance, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { session, getJwtSubject } from './auth-token-storage';

export class StaleDeleteAcknowledgement extends Error {}

const APP_VERSION_HEADER_KEY = 'APP_VERSION';

function getAppVersion(): string | undefined {
  const version =
    Application.nativeApplicationVersion ??
    Constants.nativeAppVersion 

  return typeof version === 'string' && version.trim() ? version.trim() : undefined;
}

const baseUrl = process.env.EXPO_PUBLIC_BASE_URL;
if (!baseUrl) {
  console.warn(
    '⚠️ BASE_URL 환경 변수가 설정되어 있지 않습니다. 기본값으로 http://localhost:3000 을 사용합니다.',
  );
}

/**
 * API Base URL
 * 환경변수로 관리 가능
 */

function createApiClient(): AxiosInstance {
  return axios.create({
    baseURL: baseUrl,
    timeout: 10000,
    headers: {
      'Content-Type': 'application/json',
    },
  });
}

type SessionRequest = AxiosRequestConfig & { _retry?: boolean; generation?: number };
export async function refreshAccessToken(previous: string): Promise<string> {
  const version = session.generation();
  try {
    return await session.refresh(previous, async refreshToken => {
      const { data } = await publicApi.post<{data: {accessToken: string; refreshToken: string}}>(
        '/auth/student/oauth/app/refresh', { refreshToken });
      if (!data?.refreshToken || !getJwtSubject(previous) || getJwtSubject(previous) !== getJwtSubject(data.accessToken)) {
        throw new Error('로그인 정보를 확인할 수 없습니다.');
      }
      return data;
    });
  } catch (error) {
    if ((error as {status?: number}).status === 401 && version === session.generation()) await session.set(null);
    throw error;
  }
}

function attachInterceptors(client: AxiosInstance, options: { withAuth: boolean }) {
  client.interceptors.request.use(
    async (config) => {
      // 앱 버전 헤더 추가 (서버에서 클라이언트 버전 추적/디버깅 용도)
      const appVersion = getAppVersion();
      if (appVersion) {
        const headers: any = config.headers ?? {};
        if (typeof headers.set === 'function') {
          headers.set(APP_VERSION_HEADER_KEY, appVersion);
        } else if (!headers[APP_VERSION_HEADER_KEY]) {
          headers[APP_VERSION_HEADER_KEY] = appVersion;
        }
        config.headers = headers;
      }

      if (options.withAuth) {
        const request = config as SessionRequest;
        request.generation ??= session.generation();
        const current = session.current();
        if (!current || request.generation !== session.generation()) throw new Error('로그인이 필요합니다.');
        config.headers.set('Authorization', 'Bearer ' + current.accessToken);
      }
      return config;
    },
    (error) => {
      if (__DEV__) {
        console.error('❌ Request Error');
      }
      return Promise.reject(error);
    }
  );

  client.interceptors.response.use(
    (response: AxiosResponse) => {
      if (options.withAuth && (response.config as SessionRequest).generation !== session.generation()) {
        // 이전 세션의 응답 본문은 폐기하고 삭제 완료 여부만 구분한다.
        if (
          response.config.method === 'delete' &&
          response.config.url === '/api/student/account' &&
          response.data?.data === 'ok'
        ) {
          throw new StaleDeleteAcknowledgement('세션이 변경되었습니다.');
        }
        throw new Error('세션이 변경되었습니다.');
      }
      return response;
    },
    async (error: AxiosError<ApiErrorResponse>) => {
      const status = error.response?.status;
      const requestConfig = error.config as SessionRequest | undefined;
      if (options.withAuth && status === 401 && requestConfig?.generation === session.generation()) {
        if (requestConfig._retry) {
          await session.set(null);
        } else {
          requestConfig._retry = true;
          const bearer = String(requestConfig.headers?.Authorization ?? '');
          await refreshAccessToken(bearer.slice(7));
          return client.request(requestConfig);
        }
      }

      // 에러 메시지 포맷팅
      const errorMessage = error.response?.data?.message || 
                          error.message || 
                          '알 수 없는 오류가 발생했습니다.';

      // 에러 상태별 처리
      if (error.response) {
        switch (error.response.status) {
          case 400:
            console.error('잘못된 요청입니다.');
            break;
          case 401:
            console.error('인증이 필요합니다.');
            // TODO: 로그인 페이지로 이동
            break;
          case 403:
            console.error('접근 권한이 없습니다.');
            break;
          case 404:
            console.error('요청한 리소스를 찾을 수 없습니다.');
            break;
          case 500:
            console.error('서버 오류가 발생했습니다.');
            break;
          default:
            console.error(errorMessage);
        }
      } else if (error.request) {
        console.error('네트워크 연결을 확인해주세요.');
      }

      return Promise.reject({
        message: errorMessage,
        status: error.response?.status,

      });
    }
  );
}

const publicApiClient: AxiosInstance = createApiClient();
const authApiClient: AxiosInstance = createApiClient();

attachInterceptors(publicApiClient, { withAuth: false });
attachInterceptors(authApiClient, { withAuth: true });

function createApiHelpers(client: AxiosInstance) {
  return {
    get: <T = any>(url: string, config?: AxiosRequestConfig) =>
      client.get<T>(url, config).then((res) => res.data),
    
    post: <T = any>(url: string, data?: any, config?: AxiosRequestConfig) =>
      client.post<T>(url, data, config).then((res) => res.data),
    
    put: <T = any>(url: string, data?: any, config?: AxiosRequestConfig) =>
      client.put<T>(url, data, config).then((res) => res.data),
    
    delete: <T = any>(url: string, config?: AxiosRequestConfig) =>
      client.delete<T>(url, config).then((res) => res.data),
    
    patch: <T = any>(url: string, data?: any, config?: AxiosRequestConfig) =>
      client.patch<T>(url, data, config).then((res) => res.data),
  };
}

export const publicApi = createApiHelpers(publicApiClient);
export const authApi = createApiHelpers(authApiClient);

export { publicApiClient, authApiClient };

/**
 * @deprecated 신규 코드는 publicApi 또는 authApi를 사용하세요.
 */
export const api = authApi;

export default authApiClient;
