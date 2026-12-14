import axiosClient from './axiosClient';

export async function listActiveDevelopers(config = {}) {
  const response = await axiosClient.get('/users/developers', config);
  return response.data;
}
