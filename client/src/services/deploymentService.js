import axiosClient from './axiosClient';
import { cleanParams } from '../utils/apiHelpers';

export async function listDeployments(params = {}, config = {}) {
  const response = await axiosClient.get('/deployments', {
    ...config,
    params: cleanParams(params),
  });
  return response.data;
}

export async function getDeploymentById(id, config = {}) {
  const response = await axiosClient.get(`/deployments/${id}`, config);
  return response.data;
}

export async function createDeployment(payload) {
  const response = await axiosClient.post('/deployments', cleanParams(payload));
  return response.data;
}

export async function updateDeploymentStatus(id, status) {
  const response = await axiosClient.patch(`/deployments/${id}/status`, {
    status,
  });
  return response.data;
}
