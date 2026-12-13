/**
 * Removes undefined, null, and empty-string fields so strict backend Zod
 * query/body schemas do not reject omitted optional values.
 */
export function cleanParams(params = {}) {
  const cleaned = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * Normalizes Axios/API errors into a consistent UI-friendly shape without
 * exposing tokens or internal stack details.
 */
export function extractApiError(error, fallbackMessage = 'Something went wrong. Please try again.') {
  const status = error?.response?.status ?? null;
  const data = error?.response?.data;
  const isNetworkError = !error?.response;

  const fieldErrors = {};
  if (Array.isArray(data?.errors)) {
    for (const item of data.errors) {
      if (item?.field && item?.message && !fieldErrors[item.field]) {
        fieldErrors[item.field] = item.message;
      }
    }
  }

  let message = fallbackMessage;
  if (isNetworkError) {
    message = 'Unable to reach the DeployOps server. Check your connection and try again.';
  } else if (status === 429) {
    message =
      data?.message ||
      'Too many requests. Please wait a moment before trying again.';
  } else if (typeof data?.message === 'string' && data.message.trim()) {
    message = data.message;
  }

  return {
    status,
    message,
    fieldErrors,
    isNetworkError,
    isForbidden: status === 403,
    isUnauthorized: status === 401,
    isRateLimited: status === 429,
    isServerError: typeof status === 'number' && status >= 500,
  };
}
