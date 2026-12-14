import axiosClient from './axiosClient';
import { cleanParams } from '../utils/apiHelpers';

export async function listAuditLogs(params = {}, config = {}) {
  const response = await axiosClient.get('/audit-logs', {
    ...config,
    params: cleanParams(params),
  });
  return response.data;
}
