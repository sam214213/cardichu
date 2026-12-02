"""End-to-end smoke test against a running server (default http://localhost:3000) seeded with `npm run db:seed`."""
import json, os, re, sys, time
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get('BASE_URL', 'http://localhost:3000')
PW = 'cardichu-dev-pass'
SHOTS = os.path.join(os.path.dirname(__file__), 'screenshots')
results = []
def check(name, cond, detail=''):
    results.append((name, bool(cond), detail)); print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

def api(ctx, method, path, body=None):
    r = ctx.request.fetch(f'{BASE}/api/v1/{path}', method=method, data=json.dumps(body) if body is not None else None, headers={'content-type': 'application/json', 'x-cardichu-client': '1'})
    try: return r.status, r.json()
    except Exception: return r.status, None

def login(ctx, kind, email):
    return api(ctx, 'POST', f'auth/{kind}/login', {'email': email, 'password': PW})

with sync_playwright() as p:
    b = p.chromium.launch()
    desk = dict(viewport={'width': 1366, 'height': 900})
    mob = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)

    # Public pages
    g = b.new_context(**desk); pg = g.new_page()
    pg.goto(BASE + '/'); check('home renders hero', pg.get_by_role('heading', name='Pick your spot on the show floor.').is_visible())
    check('home shows live mini map', pg.locator('svg[role=img]').count() > 0)
    pg.screenshot(path=f'{SHOTS}/01-home-desktop.png', full_page=True)
    pg.goto(BASE + '/events'); check('events directory lists shows', pg.locator('a[href^="/events/"]').count() >= 2)
    href = pg.locator('a[href^="/events/cardichu-dallas-winter"]').first.get_attribute('href'); slug = href.split('/')[-1]
    pg.goto(BASE + href); pg.wait_for_selector('canvas', timeout=20000); time.sleep(1)
    check('event page shows guest map', pg.locator('canvas').count() > 0)
    check('event page has schema.org markup', 'schema.org' in pg.content())
    pg.screenshot(path=f'{SHOTS}/02-event-desktop.png', full_page=True)
    m = b.new_context(**mob); mp = m.new_page()
    mp.goto(BASE + '/'); mp.screenshot(path=f'{SHOTS}/03-home-mobile.png', full_page=True)
    mp.goto(BASE + href); mp.wait_for_selector('canvas', timeout=20000); time.sleep(1); mp.screenshot(path=f'{SHOTS}/04-event-mobile.png', full_page=True)
    check('mobile page has no horizontal scroll', mp.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))

    # Vendor sign-up and onboarding
    s = b.new_context(**desk); sp = s.new_page()
    sp.goto(BASE + '/signup'); email = f'newvendor{int(time.time())}@example.com'
    sp.get_by_label('Your name').fill('Nia Newvendor'); sp.get_by_label('Email').fill(email); sp.get_by_label('Password').fill('a-strong-password')
    sp.get_by_role('button', name='Create account').click(); sp.wait_for_url('**/vendor/onboarding', timeout=20000)
    check('signup lands on onboarding', '/vendor/onboarding' in sp.url)
    sp.get_by_label('Business name').fill('Nia’s Neon Cards'); sp.get_by_role('button', name='Japanese').click()
    sp.get_by_role('button', name='Create business profile').click(); sp.wait_for_url('**/events', timeout=20000)
    check('onboarding creates business', '/events' in sp.url)
    st, me = api(s, 'GET', 'auth/me'); check('new vendor must verify email before booking', me['data']['vendor']['emailVerified'] is False)

    # Vendor books a table by clicking the canvas
    v = b.new_context(**desk); vp = v.new_page()
    vp.goto(BASE + '/login'); vp.get_by_label('Email').fill('vendor1@cardichu.dev'); vp.get_by_label('Password').fill(PW); vp.get_by_role('button', name='Sign in').click(); vp.wait_for_url('**/vendor', timeout=20000)
    vp.screenshot(path=f'{SHOTS}/05-vendor-dashboard.png', full_page=True)
    vp.goto(f'{BASE}/vendor/book/{slug}'); vp.wait_for_selector('canvas', timeout=20000); time.sleep(1.5)
    box = vp.locator('canvas').first.bounding_box(); W, L = 150, 100
    s_ = min(box['width'] / (W + 4), box['height'] / (L + 4)); ox = (box['width'] - W * s_) / 2; oy = (box['height'] - L * s_) / 2
    vp.mouse.click(box['x'] + ox + 37 * s_, box['y'] + oy + 24 * s_)  # table A2
    btn = vp.get_by_role('button', name=re.compile(r'^Hold 1 table'))
    check('clicking the map selects a table', btn.is_visible(timeout=5000))
    btn.click(); vp.get_by_text('Your hold').wait_for(timeout=15000)
    check('hold placed with countdown', vp.get_by_text('Expires in').is_visible())
    vp.screenshot(path=f'{SHOTS}/06-booking-hold.png', full_page=True)

    # Conflict: another vendor tries the same table
    o = b.new_context(**desk); login(o, 'vendor', 'vendor2@cardichu.dev')
    st, mapd = api(o, 'GET', f'events/{slug}/map'); a2 = next(t for t in mapd['data']['tables'] if t['label'] == 'A2')
    check('other vendors see the table on hold', a2['status'] == 'on_hold')
    evid = mapd['data']['event']['id']
    st, body = api(o, 'POST', f'vendor/events/{evid}/holds', {'tableIds': [a2['id']]})
    check('second vendor cannot hold a held table (409)', st == 409, body['error']['message'] if body else '')

    vp.get_by_label('I agree to the cancellation and transfer policy.').check()
    vp.get_by_role('button', name=re.compile(r'^Pay ')).click(); vp.wait_for_url('**/vendor/orders/**', timeout=20000)
    check('checkout completes and shows receipt', vp.get_by_text('You’re booked').is_visible())
    vp.screenshot(path=f'{SHOTS}/07-order-receipt.png', full_page=True)
    st, mapd = api(o, 'GET', f'events/{slug}/map'); a2 = next(t for t in mapd['data']['tables'] if t['label'] == 'A2')
    check('table now sold to vendor1', a2['status'] == 'sold' and a2['vendor']['name'] == 'Holo Haven')
    order_id = vp.url.split('/')[-1].split('?')[0]
    st, od = api(v, 'GET', f'vendor/orders/{order_id}'); res_id = next(r['id'] for r in od['data']['reservations'] if r['label'] == 'A2')
    st, pas = api(v, 'GET', f'vendor/passes/{res_id}'); token = pas['data']['token']
    check('QR pass token issued', token and token.startswith('CDC1.'))
    st, other = api(o, 'GET', f'vendor/orders/{order_id}'); check('vendor cannot read another vendor’s order (404)', st == 404)

    # Staff: console, designer autosave, RBAC
    a = b.new_context(**desk); ap = a.new_page()
    ap.goto(BASE + '/staff/login'); ap.get_by_label('Work email').fill('admin@cardichu.dev'); ap.get_by_label('Password').fill(PW); ap.get_by_role('button', name='Sign in to the console').click(); ap.wait_for_url('**/admin', timeout=20000)
    check('staff console home loads', ap.get_by_role('heading', name='Home').is_visible())
    ap.screenshot(path=f'{SHOTS}/08-admin-home.png', full_page=True)
    st, evs = api(a, 'GET', 'admin/events'); ev = next(e for e in evs['data'] if e['slug'] == slug)
    st, fp = api(a, 'GET', f"admin/floor-plans/{ev['floorPlanId']}"); before = len(fp['data']['plan']['document']['objects']); rev0 = fp['data']['plan']['revision']
    ap.goto(f"{BASE}/admin/floor-plans/{ev['floorPlanId']}"); ap.wait_for_selector('canvas', timeout=20000); time.sleep(1.5)
    ap.get_by_role('button', name='Round', exact=True).click()
    ap.get_by_text(re.compile(r'Saved · revision')).wait_for(timeout=15000)
    st, fp2 = api(a, 'GET', f"admin/floor-plans/{ev['floorPlanId']}")
    check('designer autosaves new object to the database', len(fp2['data']['plan']['document']['objects']) == before + 1 and fp2['data']['plan']['revision'] > rev0)
    ap.screenshot(path=f'{SHOTS}/09-designer.png')
    ap.keyboard.press('Control+z'); ap.get_by_text(re.compile(r'Saved · revision')).wait_for(timeout=15000); time.sleep(2)
    st, fp3 = api(a, 'GET', f"admin/floor-plans/{ev['floorPlanId']}")
    check('undo removes it and saves again', len(fp3['data']['plan']['document']['objects']) == before)
    ap.goto(f"{BASE}/admin/events/{ev['id']}"); ap.wait_for_selector('canvas', timeout=20000); ap.screenshot(path=f'{SHOTS}/10-admin-event.png', full_page=True)
    ap.goto(f'{BASE}/admin/orders/{order_id}'); check('staff order page shows refund panel', ap.get_by_text('Refund', exact=True).first.is_visible()); ap.screenshot(path=f'{SHOTS}/11-admin-order.png', full_page=True)

    # Check-in app as door staff
    d = b.new_context(**mob); dp = d.new_page()
    dp.goto(BASE + '/staff/login'); dp.get_by_label('Work email').fill('door@cardichu.dev'); dp.get_by_label('Password').fill(PW); dp.get_by_role('button', name='Sign in to the console').click(); dp.wait_for_url('**/admin', timeout=20000)
    st, body = api(d, 'GET', 'admin/orders'); check('check-in staff blocked from orders API (403)', st == 403)
    dp.goto(f"{BASE}/checkin?event={ev['id']}"); dp.get_by_label('Pass code').fill(token); dp.get_by_role('button', name='Check').click()
    dp.locator('div.rounded-card[role=alert]').wait_for(timeout=10000); txt = dp.locator('div.rounded-card[role=alert]').inner_text()
    check('scan shows green checked-in result', 'Checked in' in txt and 'A2' in txt, txt.replace('\n', ' | '))
    dp.screenshot(path=f'{SHOTS}/12-checkin-ok.png', full_page=True)
    dp.get_by_role('button', name='Next scan').click(); dp.get_by_label('Pass code').fill(token); dp.get_by_role('button', name='Check').click()
    dp.locator('div.rounded-card[role=alert]').wait_for(timeout=10000); check('second scan shows already checked in', 'Already checked in' in dp.locator('div.rounded-card[role=alert]').inner_text())
    dp.get_by_role('button', name='Next scan').click(); dp.get_by_label('Pass code').fill(token[:-3] + 'abc'); dp.get_by_role('button', name='Check').click()
    dp.locator('div.rounded-card[role=alert]').wait_for(timeout=10000); check('forged code rejected', 'Invalid code' in dp.locator('div.rounded-card[role=alert]').inner_text())
    dp.get_by_role('tab', name='Arrivals').click(); dp.get_by_text('tables in').wait_for(timeout=10000); dp.screenshot(path=f'{SHOTS}/13-checkin-board.png', full_page=True)

    anon = b.new_context(); st, _ = api(anon, 'GET', 'admin/events'); check('anonymous blocked from admin API (401)', st == 401)
    st, _ = api(anon, 'POST', 'auth/vendor/login', {'email': 'vendor1@cardichu.dev', 'password': 'wrong-password'}); check('wrong password rejected (401)', st == 401)
    b.close()

failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
sys.exit(1 if failed else 0)
