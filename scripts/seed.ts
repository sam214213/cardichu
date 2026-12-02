// SAMPLE DATA FOR DEVELOPMENT ONLY. Every sample vendor is tagged "sample-data" and every sample event
// description starts with "[Sample data]". Run `npm run db:reset` to wipe and reseed.
import { eq } from 'drizzle-orm';
import { db, getPool } from '@/server/db/client';
import { automationRules, eventAddons, floorPlans, promoCodes, userRoles, users, vendorMembers, vendors, announcements, eventTables } from '@/server/db/schema';
import { hashPassword } from '@/server/auth/password';
import { loadStaffActor, loadVendorActor } from '@/server/auth/rbac';
import { ensureRoleCatalog } from '@/server/services/staff';
import { createPlan, savePlan } from '@/server/services/floorplans';
import { createEvent, setStatus, saveVenue } from '@/server/services/events';
import { createManualOrder, placeOrder } from '@/server/services/checkout';
import { holdTables } from '@/server/services/booking';
import { sampleLayout } from '@/server/lib/sample-layout';

// The default password is published in the README. It is only acceptable for local development: on any server
// people can reach (APP_URL that isn't localhost) the seed refuses unless SAMPLE_PASSWORD is set to a secret value.
// (A production database was once seeded with the default, which made the sample Super Admin publicly usable.)
export const SAMPLE_PASSWORD = process.env.SAMPLE_PASSWORD || 'cardichu-dev-pass';
const appUrl = process.env.APP_URL ?? '';
if (!process.env.SAMPLE_PASSWORD && appUrl && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(appUrl)) {
  console.error(`Refusing to seed: APP_URL (${appUrl}) is not local, and the default sample password is public.\n` +
    'Set SAMPLE_PASSWORD to a long random value (deploy/deploy.sh --seed does this), or seed only local databases.');
  process.exit(1);
}
const day = 86_400_000;
const at = (days: number, hour: number) => { const d = new Date(Date.now() + days * day); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
// Show hours text for a 7-hour show starting at `iso`, with the weekday taken from the actual date in Chicago time.
const showHours = (iso: string) => { const d = new Date(iso); const f = (x: Date, o: Intl.DateTimeFormatOptions) => x.toLocaleString('en-US', { timeZone: 'America/Chicago', ...o }); return `${f(d, { weekday: 'short' })} ${f(d, { hour: 'numeric', minute: '2-digit' })} – ${f(new Date(d.getTime() + 7 * 3600_000), { hour: 'numeric', minute: '2-digit' })}`; };

async function main() {
  const [existing] = await db.select().from(users).where(eq(users.email, 'admin@cardichu.dev'));
  if (existing) { console.log('Sample data already present. Run `npm run db:reset` to start over.'); await getPool().end(); return; }
  await ensureRoleCatalog();
  const pw = await hashPassword(SAMPLE_PASSWORD);
  const staffDefs = [['admin@cardichu.dev', 'Avery Admin', 'super_admin'], ['events@cardichu.dev', 'Morgan Events', 'event_manager'], ['finance@cardichu.dev', 'Riley Finance', 'finance'], ['comms@cardichu.dev', 'Jordan Comms', 'communications'], ['door@cardichu.dev', 'Sam Door', 'checkin_staff']] as const;
  const staffIds: Record<string, string> = {};
  for (const [email, name, role] of staffDefs) {
    const [u] = await db.insert(users).values({ email, name, kind: 'staff', passwordHash: pw, emailVerifiedAt: new Date() }).returning();
    await db.insert(userRoles).values({ userId: u.id, roleKey: role });
    staffIds[role] = u.id;
  }
  const admin = (await loadStaffActor(staffIds.super_admin))!;

  const vendorDefs = [
    ['Holo Haven', 'Priya Shah', ['Japanese', 'Singles']], ['Slab City Collectibles', 'Marcus Lee', ['Graded slabs', 'Vintage']], ['Booster Barn', 'Dana Ortiz', ['Sealed product']],
    ['Vintage Vault TCG', 'Glen Park', ['Vintage', 'Singles']], ['Rookie Row Sports', 'Tasha Green', ['Sports cards', 'Graded slabs']], ['Pocket Monsters Plus', 'Ken Watanabe', ['Japanese', 'Sealed product']],
  ] as const;
  const vendorIds: string[] = [], vendorUsers: string[] = [];
  for (const [i, [biz, contact, spec]] of vendorDefs.entries()) {
    const email = `vendor${i + 1}@cardichu.dev`;
    const [u] = await db.insert(users).values({ email, name: contact, kind: 'vendor', passwordHash: pw, emailVerifiedAt: new Date() }).returning();
    await db.insert(userRoles).values({ userId: u.id, roleKey: 'vendor_owner' });
    const [v] = await db.insert(vendors).values({ slug: biz.toLowerCase().replace(/[^a-z0-9]+/g, '-'), businessName: biz, contactName: contact, contactEmail: email, phone: `(214) 555-01${10 + i}`, bio: `${biz} brings ${spec.join(' and ').toLowerCase()} to shows across Texas. (Sample vendor.)`, specialties: [...spec], socials: { instagram: `@${biz.toLowerCase().replace(/[^a-z]/g, '')}` }, tags: ['sample-data'], onboardedAt: new Date() }).returning();
    await db.insert(vendorMembers).values({ vendorId: v.id, userId: u.id, email, role: 'owner', status: 'active', permissions: { viewReservations: true, logSales: true } });
    vendorIds.push(v.id); vendorUsers.push(u.id);
  }
  const [helper] = await db.insert(users).values({ email: 'helper@cardichu.dev', name: 'Lee Helper', kind: 'vendor', passwordHash: pw, emailVerifiedAt: new Date() }).returning();
  await db.insert(userRoles).values({ userId: helper.id, roleKey: 'vendor_member' });
  await db.insert(vendorMembers).values({ vendorId: vendorIds[0], userId: helper.id, email: helper.email, role: 'member', status: 'active', permissions: { viewReservations: true, logSales: false } });

  const dallas = await saveVenue(admin, null, { name: 'Riverside Expo Hall (sample)', address: '1200 Market Center Blvd', city: 'Dallas', state: 'TX', zip: '75207', mapUrl: null, loadInInstructions: 'Load in through the west dock doors. Carts are available at Dock 2.', parking: 'Free vendor parking in Lot C.' });
  const houston = await saveVenue(admin, null, { name: 'Bayou Event Center (sample)', address: '8800 Galleria Way', city: 'Houston', state: 'TX', zip: '77056', mapUrl: null, loadInInstructions: 'Vendor entrance on the north side.', parking: 'Garage level 2, validate at the door.' });
  const layout = sampleLayout();
  const template = await createPlan(db, { name: 'Riverside Expo Hall — standard 74 tables', venueId: dallas.id, isTemplate: true, ...layout, updatedBy: admin.userId });

  const common = { timezone: 'America/Chicago', maxTablesPerVendor: 4, purchaseMode: 'instant' as const, cancellationPolicy: 'Full refund 30+ days before the show, 50% 14–29 days before, no refunds within 14 days.', transferPolicy: 'Moves to a same-price table are free. Price differences are charged or refunded.', taxRateBps: 0, widthFt: 150, lengthFt: 100 };
  const ev = await createEvent(admin, { ...common, showHours: showHours(at(24, 16)), name: 'Cardichu Dallas Winter Show', city: 'Dallas', state: 'TX', venueId: dallas.id, startsAt: at(24, 16), endsAt: at(24, 23), loadInAt: at(24, 13), loadOutAt: at(25, 0), description: '[Sample data] Texas’ friendliest Pokémon and TCG show: 74 vendor tables, graded slabs, Japanese imports and a trade night area.', salesOpenAt: at(-10, 14), salesCloseAt: at(22, 23), earlyBirdEndsAt: at(-2, 6), lateStartsAt: at(17, 6), templatePlanId: template.id });
  await db.insert(eventAddons).values([{ eventId: ev.id, name: 'Extra chair', priceCents: 1000, maxPerOrder: 4 }, { eventId: ev.id, name: 'Electricity drop', description: '110V outlet at your table', priceCents: 3500, maxPerOrder: 1 }, { eventId: ev.id, name: 'Display case rental', priceCents: 2000, maxPerOrder: 3 }]);
  await setStatus(admin, ev.id, 'sales_open');
  const ev2 = await createEvent(admin, { ...common, showHours: showHours(at(70, 15)), name: 'Cardichu Houston Spring Show', city: 'Houston', state: 'TX', venueId: houston.id, startsAt: at(70, 15), endsAt: at(70, 22), loadInAt: at(70, 12), loadOutAt: at(70, 23), description: '[Sample data] Our first Houston show. Table sales open soon.', salesOpenAt: at(20, 14), salesCloseAt: at(68, 23), earlyBirdEndsAt: at(35, 6), lateStartsAt: at(60, 6), templatePlanId: template.id });
  await setStatus(admin, ev2.id, 'published');
  const past = await createEvent(admin, { ...common, showHours: showHours(at(-40, 16)), name: 'Cardichu Dallas Fall Show', city: 'Dallas', state: 'TX', venueId: dallas.id, startsAt: at(-40, 16), endsAt: at(-40, 23), description: '[Sample data] Past show used for reports and “book your next show” emails.', templatePlanId: template.id });

  const tables = await db.select().from(eventTables).where(eq(eventTables.eventId, ev.id));
  const byLabel = (l: string) => tables.find((t) => t.label === l)!.id;
  await createManualOrder(admin, { vendorId: vendorIds[1], eventId: ev.id, tableIds: [byLabel('A6'), byLabel('A7')], method: 'phone', note: 'Sample phone sale' });
  await createManualOrder(admin, { vendorId: vendorIds[2], eventId: ev.id, tableIds: [byLabel('C3')], method: 'cash', note: 'Sample cash sale' });
  await createManualOrder(admin, { vendorId: vendorIds[3], eventId: ev.id, tableIds: [byLabel('D9')], method: 'comp', note: 'Sample sponsor comp' });
  await createManualOrder(admin, { vendorId: vendorIds[4], eventId: ev.id, tableIds: [byLabel('E1')], method: 'check', note: 'Sample check' });
  const v6 = (await loadVendorActor(vendorUsers[5]))!;
  await holdTables(v6, ev.id, [byLabel('B4')]);
  await placeOrder(v6, ev.id, { addons: [], acceptTerms: true }); // dev payment adapter: simulated, no money moves
  for (const [i, vid] of vendorIds.slice(0, 4).entries()) {
    const pt = await db.select().from(eventTables).where(eq(eventTables.eventId, past.id));
    await createManualOrder(admin, { vendorId: vid, eventId: past.id, tableIds: [pt[i * 3].id], method: 'cash', note: 'Sample past booking' });
  }

  await db.insert(promoCodes).values([
    { code: 'WELCOME25', description: '$25 off for first-time vendors (sample)', discountType: 'fixed', amount: 2500, eligibility: 'new_vendors', perVendorLimit: 1, stackable: true, createdBy: admin.userId },
    { code: 'DALLAS10', description: '10% off Dallas tables (sample)', discountType: 'percent', amount: 10, eventIds: [ev.id], usageLimit: 50, perVendorLimit: 1, stackable: true, createdBy: admin.userId },
    { code: 'SPONSOR-FREE', description: 'One free standard table (sample, single use)', discountType: 'free_table', amount: 0, tierKeys: ['standard'], usageLimit: 1, perVendorLimit: 1, stackable: true, createdBy: admin.userId },
  ]);
  await db.insert(automationRules).values([
    { name: '7 days before: show reminder', trigger: 'before_event', offsetHours: 168, subject: '{event_name} is one week away', body: 'Hi {first_name},\n\nYou are at table {table_number}. Load-in starts {load_in_time}.' },
    { name: 'Morning of: load-in reminder', trigger: 'before_event', offsetHours: 6, subject: 'Load-in today for {event_name}', body: 'Hi {first_name}, doors for vendors open {load_in_time}. Bring your QR pass.' },
    { name: 'After the show: book your next one', trigger: 'after_event', offsetHours: 24, subject: 'Thanks for vending at {event_name}', body: 'Hi {first_name},\n\nThank you for coming. Our next shows are open for booking now.' },
    { name: 'Abandoned hold after 1 hour', trigger: 'abandoned_hold', offsetHours: 1, subject: 'Your table at {event_name} is still available', body: 'Hi {first_name}, your hold expired. Some tables are still open.', enabled: false },
  ]);
  await db.insert(announcements).values({ eventId: ev.id, title: 'Load-in map posted', body: 'Use the west dock doors. Carts are at Dock 2. (Sample announcement.)', createdBy: admin.userId });
  void floorPlans; void savePlan;
  console.log(`Sample data ready.\n  Staff:   admin@ / events@ / finance@ / comms@ / door@cardichu.dev\n  Vendors: vendor1@ … vendor6@cardichu.dev, helper@cardichu.dev (team member)\n  Password for every sample account: ${SAMPLE_PASSWORD}`);
  await getPool().end();
}
main().catch(async (e) => { console.error(e); await getPool().end(); process.exit(1); });
