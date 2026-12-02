import { router } from '@/server/router';
import { publicRoutes } from '@/server/api/public';

export const dynamic = 'force-dynamic';
export const { GET, POST, PUT, PATCH, DELETE } = router(publicRoutes);
