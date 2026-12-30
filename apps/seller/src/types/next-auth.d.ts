import { DefaultSession } from 'next-auth';

declare module 'next-auth' {
  interface Session {
    user: {
      accessToken: string;
      role: string;
      storeId: string | null;
      tokenError?: boolean;
      /** 갱신할 때가 지났는데 토큰이 바뀌지 않았다(갱신 응답을 잃었을 수 있다). */
      refreshOverdue?: boolean;
    } & DefaultSession['user'];
  }

  interface User {
    accessToken: string;
    refreshToken: string;
    role: string;
    storeId: string | null;
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    accessToken: string;
    refreshToken: string;
    accessTokenExpires: number;
    role: string;
    storeId: string | null;
    error?: string;
  }
}
