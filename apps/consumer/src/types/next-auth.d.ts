import { DefaultSession } from 'next-auth';

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      accessToken: string;
      role: string;
      tokenError?: boolean;
      /** 갱신할 때가 지났는데 토큰이 바뀌지 않았다(갱신 응답을 잃었을 수 있다). */
      refreshOverdue?: boolean;
    } & DefaultSession['user'];
  }

  interface User {
    id: string;
    accessToken: string;
    refreshToken: string;
    role: string;
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    id: string;
    accessToken: string;
    refreshToken: string;
    accessTokenExpires: number;
    role: string;
    error?: string;
  }
}
