import axiosClient from './axiosClient';
import { cleanParams } from '../utils/apiHelpers';

export async function getDashboardSummary(params = {}, config = {}) {
  const response = await axiosClient.get('/dashboard/summary', {
    ...config,
    params: cleanParams(params),
  });
  return response.data;
}
