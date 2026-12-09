import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Role } from '../auth/types';
import { api } from '../lib/api';

// Shape of PATCH /me (backend src/account/account.service.ts).
export interface Profile {
  id: string;
  fullName: string;
  mobile: string;
  email: string;
  role: Role;
  status: string;
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values: { fullName: string; email: string }) => {
      const { data } = await api.patch<Profile>('/me', values);
      return data;
    },
    // The page and the dashboard read the same ['me'] entry.
    onSuccess: (profile) => {
      queryClient.setQueryData(['me'], profile);
    },
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: async (values: {
      currentPassword: string;
      newPassword: string;
    }) => {
      await api.post('/me/password', values);
    },
  });
}
