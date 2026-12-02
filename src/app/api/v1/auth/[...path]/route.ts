import { router } from '@/server/router';
import { authRoutes } from '@/server/api/auth';

export const dynamic = 'force-dynamic';
export const { GET, POST, PUT, PATCH, DELETE } = router(authRoutes);
