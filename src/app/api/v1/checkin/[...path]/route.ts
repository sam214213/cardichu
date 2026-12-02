import { router } from '@/server/router';
import { checkinRoutes } from '@/server/api/checkin';

export const dynamic = 'force-dynamic';
export const { GET, POST, PUT, PATCH, DELETE } = router(checkinRoutes);
