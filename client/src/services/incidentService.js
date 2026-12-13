import axiosClient from './axiosClient';
import { cleanParams } from '../utils/apiHelpers';

export async function listIncidents(params = {}, config = {}) {
  const response = await axiosClient.get('/incidents', {
    ...config,
    params: cleanParams(params),
  });
  return response.data;
}

export async function getIncidentById(id, config = {}) {
  const response = await axiosClient.get(`/incidents/${id}`, config);
  return response.data;
}

export async function createIncident(payload) {
  const response = await axiosClient.post('/incidents', cleanParams(payload));
  return response.data;
}

export async function updateIncident(id, payload) {
  const response = await axiosClient.patch(`/incidents/${id}`, payload);
  return response.data;
}

export async function updateIncidentStatus(id, payload) {
  const response = await axiosClient.patch(
    `/incidents/${id}/status`,
    cleanParams(payload)
  );
  return response.data;
}

export async function addIncidentComment(id, payload) {
  const response = await axiosClient.post(`/incidents/${id}/comments`, payload);
  return response.data;
}

export async function linkDeployment(id, deploymentId) {
  const response = await axiosClient.post(`/incidents/${id}/link-deployment`, {
    deploymentId,
  });
  return response.data;
}
