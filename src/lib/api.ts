export interface ApiResponse<T = unknown> {
    success: boolean;
    message?: string;
    data?: T;
    [key: string]: unknown;
}

// The tab remembers a selector only. Credentials stay in server-set HttpOnly cookies.
const preference = 'hm-account'
let active = ''
try { active = sessionStorage.getItem(preference) || localStorage.getItem(preference) || '' } catch { /* private browsing */ }
export function currentAccount() { return active }
export function selectAccount(key: string, remember = true) {
    active = key
    try {
        if (key) {
            sessionStorage.setItem(preference, key)
            if (remember) localStorage.setItem(preference, key)
        } else {
            sessionStorage.removeItem(preference)
            if (remember) localStorage.removeItem(preference)
        }
    } catch { /* preferences are optional */ }
}

export function accountFetch(endpoint: string, options: RequestInit = {}, key = active) {
    if (!endpoint.startsWith('/api/')) throw new Error('Недопустимый адрес запроса')
    const headers = new Headers(options.headers)
    if (key && endpoint !== '/api/public-config') headers.set('X-Hoodak-Account', key)
    if (options.body && !headers.has('Content-Type')) headers.set('Content-Type','application/json')
    return fetch(endpoint, { ...options, credentials:'same-origin', cache:'no-store', headers })
}

export async function apiFetch<T = unknown>(
    endpoint: string,
    options: RequestInit = {},
    key = active
): Promise<T> {
    const response = await accountFetch(endpoint, options, key);
    if (response.status === 401 && key && key === active &&
        !['/api/session','/api/login','/api/register','/api/logout'].includes(endpoint)) {
        window.dispatchEvent(new Event('hm-session-check'));
    }
    const text = await response.text();
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        // If not JSON, use text as message
        data = { message: text };
    }

    if (!response.ok) {
        const payload = data as Record<string, unknown>;
        const error = new Error((payload?.message as string) || response.statusText || `API Error: ${response.status}`) as Error & { status?: number, statusText?: string };
        if (endpoint === '/api/register' && payload?.accountCreated === true) {
            Object.assign(error, { accountCreated: true });
        }
        error.status = response.status;
        error.statusText = response.statusText;
        throw error;
    }

    return data as T;
}
