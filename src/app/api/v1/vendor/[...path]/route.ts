import { router } from '@/server/router';
import { vendorRoutes } from '@/server/api/vendor';

export const dynamic = 'force-dynamic';
export const { GET, POST, PUT, PATCH, DELETE } = router(vendorRoutes);
