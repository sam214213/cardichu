import { router } from '@/server/router';
import { adminRoutes } from '@/server/api/admin';

export const dynamic = 'force-dynamic';
export const { GET, POST, PUT, PATCH, DELETE } = router(adminRoutes);
