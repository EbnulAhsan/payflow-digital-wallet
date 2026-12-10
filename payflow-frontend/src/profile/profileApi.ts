import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AuthResponse, Role } from '../auth/types';
import { useAuth } from '../auth/useAuth';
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

// POST /me/password (backend src/auth/password.controller.ts) revokes every
// session and answers with a new one for this browser, so it stays signed in.
export function useChangePassword() {
  const { startSession } = useAuth();
  return useMutation({
    mutationFn: async (values: {
      currentPassword: string;
      newPassword: string;
    }) => {
      const { data } = await api.post<AuthResponse>('/me/password', values);
      return data;
    },
    onSuccess: (response) => {
      startSession(response);
    },
  });
}
