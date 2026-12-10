export type Role = 'ADMIN' | 'AGENT' | 'CUSTOMER' | 'MERCHANT';

export interface AuthUser {
  id: string;
  fullName: string;
  mobile: string;
  email: string;
  role: Role;
  // FR-ADM-03: true until the user sets their own password; every screen but
  // /set-password is closed until then.
  mustResetPw: boolean;
}

// Body of POST /auth/login and POST /auth/refresh.
export interface AuthResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: AuthUser;
}
