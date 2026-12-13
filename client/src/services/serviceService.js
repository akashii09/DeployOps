import axiosClient from './axiosClient';
import { cleanParams } from '../utils/apiHelpers';

const PRESERVE_EMPTY_STRING_FIELDS = new Set(['description']);

function buildServiceUpdatePayload(payload = {}) {
  const sanitized = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (value === '' && !PRESERVE_EMPTY_STRING_FIELDS.has(key)) {
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}

export async function listServices(params = {}, config = {}) {
  const response = await axiosClient.get('/services', {
    ...config,
    params: cleanParams(params),
  });
  return response.data;
}

export async function getServiceById(id, config = {}) {
  const response = await axiosClient.get(`/services/${id}`, config);
  return response.data;
}

export async function createService(payload) {
  const response = await axiosClient.post('/services', cleanParams(payload));
  return response.data;
}

export async function updateService(id, payload) {
  const response = await axiosClient.patch(
    `/services/${id}`,
    buildServiceUpdatePayload(payload)
  );
  return response.data;
}

export async function deactivateService(id) {
  const response = await axiosClient.patch(`/services/${id}/deactivate`);
  return response.data;
}
