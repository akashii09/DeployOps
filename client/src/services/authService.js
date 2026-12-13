import axiosClient from './axiosClient';

export async function login({ email, password }) {
  const response = await axiosClient.post('/auth/login', {
    email: email.trim(),
    password,
  });
  return response.data;
}

export async function register({ name, email, password }) {
  const response = await axiosClient.post('/auth/register', {
    name: name.trim(),
    email: email.trim(),
    password,
  });
  return response.data;
}

export async function getCurrentUser(config = {}) {
  const response = await axiosClient.get('/auth/me', config);
  return response.data;
}
