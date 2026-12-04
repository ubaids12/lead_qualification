export interface HealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  services: {
    database: boolean;
    queue: boolean;
    storage: boolean;
  };
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export class ApiClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string = import.meta.env.VITE_API_BASE_URL ?? '/api') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  public async get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  public async post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  public async patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }

  public async delete<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  public async getHealth(): Promise<HealthResponse> {
    return this.get<HealthResponse>('/health');
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    if (!response.ok) {
      let message = `API request failed: ${response.status} ${response.statusText}`;
      let code = 'API_ERROR';
      try {
        const errorJson = (await response.json()) as {
          error?: { code?: string; message?: string };
        };
        if (errorJson.error?.message) {
          message = errorJson.error.message;
        }
        if (errorJson.error?.code) {
          code = errorJson.error.code;
        }
      } catch {
        // Ignore JSON parse errors on non-JSON error responses
      }
      throw new ApiError(message, response.status, code);
    }

    return (await response.json()) as T;
  }
}

export const apiClient = new ApiClient();
